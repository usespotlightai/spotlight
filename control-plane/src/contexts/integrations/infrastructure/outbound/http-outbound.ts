import { EgressBlockedError } from '@integrations/application/errors/egress-blocked.error';
import { tokenRefused } from '@integrations/application/errors/token-refused';
import type { Credentials } from '@integrations/application/ports/integration-runtime.port';
import type { ConnectionToken } from '@integrations/domain/value-objects/connection-token.vo';
import type {
  AuthIR,
  RequestIR,
} from '@integrations/infrastructure/integrations/integration.compile';
import {
  type RequestBody,
  requiredBodyOf,
  requiredTextOf,
  type Templated,
} from '@integrations/infrastructure/integrations/templating';
import {
  cappedReply,
  cappedText,
} from '@integrations/infrastructure/outbound/capped-body';
import {
  type Dressed,
  followed,
  sameHost,
} from '@integrations/infrastructure/outbound/followed-redirects';
import type { OutboundPolicy } from '@integrations/infrastructure/outbound/outbound-policy';
import {
  applyInjected,
  redactInjected,
  redactInjectedIn,
} from '@integrations/infrastructure/outbound/secret-injection';
import type { CelVariables } from '@platform/expressions/cel-variables';
import { EvaluationBudget } from '@platform/expressions/evaluation-budget';
import { isTrue, value } from '@platform/expressions/readings';
import { InjectedSecrets } from '@secrets/application/contracts/injected-secrets.contract';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

export interface OutboundResult {
  readonly ok: boolean;
  readonly status: number;
  readonly response: unknown;
  readonly capture: Record<string, unknown>;
  /** Why an expression that reads the answer had no answer itself, where one had none because of its time or size. */
  readonly unread?: string;
  /** Whether the service accepted the call is not known, and why. It is not `ok` then. */
  readonly undecided?: string;
}

export interface PlainRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}

interface Sendable extends Omit<PlainRequest, 'body'> {
  readonly body?: string | Uint8Array<ArrayBuffer>;
}

export interface SentFile {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly type: string;
}

export interface Answered {
  readonly ok: boolean;
  readonly status: number;
  readonly response: unknown;
}

type Fetch = typeof globalThis.fetch;

interface Dispatched {
  readonly reply: Response;
  readonly injected: InjectedSecrets;
}

export const MAX_ANSWER_BYTES = 4 * 1024 * 1024;

const MAX_FILE_BYTES = 25 * 1024 * 1024;

// Stands for the token while Spotlight finds out where a request goes, so that no message can hold the token.
const PROBE = 'connection-token';

// What of a request was written with the token, so that a redirect does not take it along.
interface TokenUse {
  readonly headers: readonly string[];
  readonly body: boolean;
}

const UNUSED: TokenUse = { headers: [], body: false };

interface Prepared {
  readonly plain: PlainRequest;
  readonly tokenUse: TokenUse;
}

const withConnection = (
  against: CelVariables,
  connection: string,
): CelVariables => ({ ...against, connection });

export class HttpOutbound {
  constructor(
    private readonly policy: OutboundPolicy,
    private readonly fetch: Fetch = policy.fetch,
  ) {}

  async run(
    request: RequestIR,
    against: CelVariables,
    credentials: Credentials,
    token: ConnectionToken | null = null,
  ): Promise<OutboundResult> {
    const sent = await this.send(request, against, token, credentials);

    if (!sent) {
      return { ok: false, status: 0, response: null, capture: {} };
    }

    const { reply, injected } = sent;

    return answeredWith(
      request,
      against,
      reply.status,
      redactInjectedIn(injected, await parse(reply)),
    );
  }

  async upload(
    request: RequestIR,
    against: CelVariables,
    credentials: Credentials,
    file: SentFile,
    token: ConnectionToken | null = null,
  ): Promise<OutboundResult> {
    const prepared = this.prepared(request, against, token);

    if (!prepared) {
      return { ok: false, status: 0, response: null, capture: {} };
    }

    const { plain, tokenUse } = prepared;

    const { reply, injected } = await this.dispatch(
      {
        ...plain,
        headers: has(plain.headers, 'content-type')
          ? plain.headers
          : { ...plain.headers, 'content-type': file.type },
        body: file.bytes,
      },
      request.auth,
      token,
      { ...tokenUse, body: false },
      credentials,
    );

    return answeredWith(
      request,
      against,
      reply.status,
      redactInjectedIn(injected, await parse(reply)),
    );
  }

  async bytes(
    request: RequestIR,
    against: CelVariables,
    credentials: Credentials,
    token: ConnectionToken | null = null,
  ): Promise<Uint8Array> {
    const sent = await this.send(request, against, token, credentials);

    if (!sent) {
      throw new UpstreamError(
        'fetching a file',
        'it names nowhere to fetch it from',
      );
    }

    const { reply } = sent;
    const beside: CelVariables = {
      ...against,
      status: reply.status,
      headers: Object.fromEntries(reply.headers),
    };

    const { ok, undecided } = acceptanceOf(request, beside, reply.status);

    if (!ok) {
      await reply.body?.cancel();

      throw new UpstreamError(
        'fetching a file',
        undecided ?? `the host answered ${reply.status} without it`,
        reply.status,
      );
    }

    const capped = cappedReply(
      reply,
      MAX_FILE_BYTES,
      () =>
        new UpstreamError(
          'fetching a file',
          `it is larger than the ${MAX_FILE_BYTES / 1024 / 1024} MB Spotlight keeps of a file`,
        ),
    );

    return new Uint8Array(await capped.arrayBuffer());
  }

  async answer(
    request: PlainRequest,
    auth: AuthIR | null,
    connection: ConnectionToken | null,
    credentials: Credentials,
  ): Promise<Answered> {
    const { reply, injected } = await this.dispatch(
      request,
      auth,
      connection,
      UNUSED,
      credentials,
    );
    const status = reply.status;

    return {
      ok: accepted(status),
      status,
      response: redactInjectedIn(
        injected,
        parsed(
          await cappedText(
            reply,
            MAX_ANSWER_BYTES,
            () =>
              new UpstreamError(
                `reading what ${new URL(request.url).host} answered`,
                `it is larger than the ${MAX_ANSWER_BYTES / 1024 / 1024} MB Spotlight reads from a tool`,
              ),
          ),
        ),
      ),
    };
  }

  private async send(
    request: RequestIR,
    against: CelVariables,
    token: ConnectionToken | null,
    credentials: Credentials,
  ): Promise<Dispatched | null> {
    const prepared = this.prepared(request, against, token);

    return prepared
      ? this.dispatch(
          prepared.plain,
          request.auth,
          token,
          prepared.tokenUse,
          credentials,
        )
      : null;
  }

  // The request with the token where its expressions name it. They see the token only when the request goes to a server that may have it.
  private prepared(
    request: RequestIR,
    against: CelVariables,
    token: ConnectionToken | null,
  ): Prepared | null {
    if (!token) {
      const plain = this.rendered(request, against);

      return plain && { plain, tokenUse: UNUSED };
    }

    const probed = this.rendered(request, withConnection(against, PROBE));

    if (!probed) {
      return null;
    }

    const refused = tokenRefused(token, probed.url);

    if (refused) {
      return this.withoutToken(request, against, probed, refused);
    }

    const plain = this.rendered(request, withConnection(against, token.value));

    if (!plain) {
      return null;
    }

    // Another address than the one that was asked about: the address depends on the token itself.
    if (!token.mayGoTo(plain.url)) {
      throw new UpstreamError(
        'sending a request',
        'its address depends on the token of the connection, so Spotlight did not send it',
      );
    }

    return {
      plain,
      tokenUse: {
        headers: [
          ...new Set([
            ...Object.keys(plain.headers),
            ...Object.keys(probed.headers),
          ]),
        ].filter((name) => plain.headers[name] !== probed.headers[name]),
        body: plain.body !== probed.body,
      },
    };
  }

  // A request that would read otherwise with a token uses the token, so it is refused.
  private withoutToken(
    request: RequestIR,
    against: CelVariables,
    probed: PlainRequest,
    refused: Error,
  ): Prepared {
    const plain = this.untouched(request, against);

    if (!plain || !sameRequest(plain, probed)) {
      throw refused;
    }

    return { plain, tokenUse: UNUSED };
  }

  private untouched(
    request: RequestIR,
    against: CelVariables,
  ): PlainRequest | null {
    try {
      return this.rendered(request, against);
    } catch {
      return null;
    }
  }

  rendered(request: RequestIR, against: CelVariables): PlainRequest | null {
    const url = this.templated(request.url, against);

    if (!nonEmpty(url)) {
      return null;
    }

    const headers: Record<string, string> = {};
    for (const header of request.headers) {
      const read = this.templated(header.value, against);
      if (read !== null) {
        headers[header.name] = read;
      }
    }

    const query = new URLSearchParams();
    for (const each of request.query) {
      const read = this.templated(each.value, against);
      if (read !== null) {
        query.set(each.name, read);
      }
    }
    const target = query.size > 0 ? `${url}?${query.toString()}` : url;

    const body = this.body(request, against);
    if (body?.json && !has(headers, 'content-type')) {
      headers['content-type'] = 'application/json';
    }

    return {
      method: request.method,
      url: target,
      headers,
      ...(body ? { body: body.text } : {}),
    };
  }

  private async dispatch(
    request: Sendable,
    auth: AuthIR | null,
    connection: ConnectionToken | null,
    tokenUse: TokenUse,
    credentials: Credentials,
  ): Promise<Dispatched> {
    let injected = InjectedSecrets.none();

    try {
      const { reply } = await followed(
        this.fetch,
        this.policy,
        request,
        async (hop): Promise<Dressed> => {
          const refused = connection ? tokenRefused(connection, hop.url) : null;

          if (
            refused &&
            ((tokenUse.body && hop.body !== undefined) ||
              connection?.isIn(hop.url))
          ) {
            throw refused;
          }

          const kept = Object.entries(request.headers).filter(
            ([name]) => !refused || !tokenUse.headers.includes(name),
          );

          if (!sameHost(hop.url, request.url)) {
            return {
              url: redactInjected(injected, hop.url),
              headers: Object.fromEntries(
                kept.filter(([name]) => name.toLowerCase() !== 'authorization'),
              ),
            };
          }

          if (refused && auth?.kind === 'oauth2' && hop.url === request.url) {
            throw refused;
          }

          const url = new URL(hop.url);
          const headers = Object.fromEntries(kept);
          injected = await this.authorize(
            auth,
            refused ? null : connection,
            url,
            headers,
            credentials,
          );

          return { url: url.href, headers };
        },
      );

      return { reply, injected };
    } catch (error) {
      if (injected.isEmpty || error instanceof EgressBlockedError) {
        throw error;
      }

      throw new UpstreamError(
        `reaching ${new URL(request.url).host}`,
        redactInjected(
          injected,
          error instanceof Error ? error.message : String(error),
        ),
      );
    }
  }

  private templated(template: Templated, against: CelVariables): string | null {
    return requiredTextOf(template, against);
  }

  private body(request: RequestIR, against: CelVariables): RequestBody | null {
    return request.body ? requiredBodyOf(request.body, against) : null;
  }

  private async authorize(
    auth: AuthIR | null,
    connection: ConnectionToken | null,
    url: URL,
    headers: Record<string, string>,
    credentials: Credentials,
  ): Promise<InjectedSecrets> {
    if (auth?.kind === 'oauth2' && connection) {
      headers.authorization = `Bearer ${connection.value}`;
    }

    if (auth?.kind !== 'secrets') {
      return InjectedSecrets.none();
    }

    const injected = await credentials.injectedFor(url.href, auth.secrets);
    applyInjected(injected, { url, headers });

    return injected;
  }
}

export const answeredWith = (
  request: RequestIR,
  against: CelVariables,
  status: number,
  response: unknown,
): OutboundResult => {
  const { against: beside, budget } = EvaluationBudget.apart({
    ...against,
    response,
    status,
  });

  const capture: Record<string, unknown> = {};
  for (const each of request.capture) {
    capture[each.name] = value(each.value, beside);
  }

  const { ok, undecided } = acceptanceOf(request, beside, status);
  const unread = firstOf(budget.unanswered)?.reason;

  return {
    ok,
    status,
    response,
    capture,
    ...(nonEmpty(unread) ? { unread } : {}),
    ...(undecided === undefined ? {} : { undecided }),
  };
};

const accepted = (status: number): boolean => status >= 200 && status < 300;

interface Acceptance {
  readonly ok: boolean;
  readonly undecided?: string;
}

const acceptanceOf = (
  request: RequestIR,
  against: CelVariables,
  status: number,
): Acceptance => {
  if (request.expect?.success) {
    const { against: beside, budget } = EvaluationBudget.apart(against);
    const ok = isTrue(request.expect.success, beside);
    const stopped = firstOf(budget.unanswered);

    // Some services answer 200 and say in the text that they refused, so the status does not decide it instead.
    return stopped
      ? {
          ok: false,
          undecided: `The service answered ${status}. Whether it accepted the call is not known, because the expression that says so ${stopped.reason}`,
        }
      : { ok };
  }

  return {
    ok: request.expect?.status
      ? request.expect.status.includes(status)
      : accepted(status),
  };
};

const sameRequest = (one: PlainRequest, other: PlainRequest): boolean =>
  one.url === other.url &&
  one.body === other.body &&
  sameHeaders(one.headers, other.headers);

const sameHeaders = (
  one: Readonly<Record<string, string>>,
  other: Readonly<Record<string, string>>,
): boolean =>
  Object.keys(one).length === Object.keys(other).length &&
  Object.entries(one).every(([name, read]) => other[name] === read);

const has = (headers: Record<string, string>, name: string): boolean =>
  Object.keys(headers).some((key) => key.toLowerCase() === name);

const parse = async (reply: Response): Promise<unknown> =>
  parsed(
    await cappedText(
      reply,
      MAX_ANSWER_BYTES,
      () =>
        new UpstreamError(
          'reading an answer',
          `it is larger than the ${MAX_ANSWER_BYTES / 1024 / 1024} MB Spotlight reads from a call`,
        ),
    ),
  );

export const parsed = (body: string): unknown => {
  if (body === '') {
    return null;
  }

  try {
    return JSON.parse(body);
  } catch {
    return body;
  }
};
