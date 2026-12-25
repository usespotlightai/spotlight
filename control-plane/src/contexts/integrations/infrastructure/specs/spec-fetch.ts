import { EgressBlockedError } from '@integrations/application/errors/egress-blocked.error';
import { TokenHostNotAgreedError } from '@integrations/application/errors/token-host-not-agreed.error';
import {
  echoesToken,
  tokenRefused,
} from '@integrations/application/errors/token-refused';
import type { Credentials } from '@integrations/application/ports/integration-runtime.port';
import type { ConnectionToken } from '@integrations/domain/value-objects/connection-token.vo';
import { cappedText } from '@integrations/infrastructure/outbound/capped-body';
import {
  type Dressed,
  followed,
  type Hop,
} from '@integrations/infrastructure/outbound/followed-redirects';
import type { OutboundPolicy } from '@integrations/infrastructure/outbound/outbound-policy';
import {
  applyInjected,
  redactInjected,
} from '@integrations/infrastructure/outbound/secret-injection';
import {
  notReadAs,
  SpecHostNotAgreed,
  SpecUnreadable,
} from '@integrations/infrastructure/specs/operation-record';
import { causeOf, fieldOf } from '@platform/json/field-of';
import { InjectedSecrets } from '@secrets/application/contracts/injected-secrets.contract';
import type { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';

type Fetch = typeof globalThis.fetch;

export const MAX_READ_BYTES = 64 * 1024 * 1024;

export const READ_WITHIN_MS = 30_000;

export interface SpecRequest {
  readonly url: string;
  readonly method: 'GET' | 'POST';
  readonly accept: string;
  readonly body?: string;
}

export interface SpecInjection {
  readonly apiHost: string | null;
  readonly secrets: readonly SecretName[];
  readonly connection: ConnectionToken | null;
  readonly credentials: Credentials;
}

const UNAUTHORIZED = 401;

export class SpecUnauthorized extends SpecUnreadable {
  constructor(because: string) {
    super(because);
    this.name = 'SpecUnauthorized';
  }
}

const hostOf = (url: string): string => new URL(url).host.toLowerCase();

const codeOf = (error: unknown): string => {
  const cause = causeOf(error) ?? error;
  const code = fieldOf(cause, 'code');

  return typeof code === 'string'
    ? code
    : cause instanceof Error
      ? cause.message
      : String(cause);
};

export class SpecFetch {
  constructor(
    private readonly policy: OutboundPolicy,
    private readonly fetch: Fetch = policy.fetch,
  ) {}

  async text(request: SpecRequest, injection: SpecInjection): Promise<string> {
    const signal = AbortSignal.timeout(READ_WITHIN_MS);
    let injected = InjectedSecrets.none();

    try {
      const { reply, url } = await followed(
        this.fetch,
        this.policy,
        request,
        async (hop) => {
          const dressed = await this.dressed(hop, request, injection);

          if (dressed.injected.isEmpty) {
            return { ...dressed, url: redactInjected(injected, dressed.url) };
          }

          injected = dressed.injected;

          return dressed;
        },
        signal,
      );

      if (!reply.ok) {
        await reply.body?.cancel();
        const because = `could not be read: ${hostOf(url)} answered ${reply.status}`;

        throw reply.status === UNAUTHORIZED
          ? new SpecUnauthorized(because)
          : new SpecUnreadable(because);
      }

      return await cappedText(
        reply,
        MAX_READ_BYTES,
        () =>
          new SpecUnreadable(
            `is larger than the ${MAX_READ_BYTES / 1024 / 1024} MB Spotlight reads`,
          ),
      );
    } catch (error) {
      if (signal.aborted) {
        throw new SpecUnreadable(
          `took longer than ${READ_WITHIN_MS / 1000} seconds to read`,
        );
      }

      if (
        error instanceof SpecUnreadable ||
        error instanceof EgressBlockedError
      ) {
        throw error;
      }

      throw new SpecUnreadable(
        `could not be read: ${hostOf(request.url)}: ${redactInjected(injected, codeOf(error))}`,
      );
    }
  }

  private async dressed(
    hop: Hop,
    request: SpecRequest,
    injection: SpecInjection,
  ): Promise<Dressed & { readonly injected: InjectedSecrets }> {
    const url = new URL(hop.url);
    const headers: Record<string, string> = { accept: request.accept };

    if (hop.body !== undefined) {
      headers['content-type'] = 'application/json';
    }

    if (echoesToken(injection.connection, hop.url)) {
      throw new SpecUnreadable(
        `was not read: it was redirected to ${hostOf(hop.url)} with the token of the connection in the address`,
      );
    }

    if (hostOf(hop.url) !== injection.apiHost) {
      return { url: url.href, headers, injected: InjectedSecrets.none() };
    }

    if (injection.connection) {
      const refused = tokenRefused(injection.connection, hop.url);

      if (refused) {
        const because = notReadAs(refused);

        throw refused instanceof TokenHostNotAgreedError
          ? new SpecHostNotAgreed(because)
          : new SpecUnreadable(because);
      }

      headers.authorization = `Bearer ${injection.connection.value}`;
    }

    const injected =
      injection.secrets.length > 0
        ? await injection.credentials.injectedFor(hop.url, injection.secrets)
        : InjectedSecrets.none();
    applyInjected(injected, { url, headers });

    return { url: url.href, headers, injected };
  }
}
