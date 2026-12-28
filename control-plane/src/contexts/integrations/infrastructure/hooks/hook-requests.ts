import { createHash } from 'node:crypto';

import { OutboundHostsUnreadError } from '@identity/application/errors/outbound-hosts-unread.error';
import type { WorkspaceOutboundScopePort } from '@identity/application/ports/workspace-outbound-scope.port';
import { EgressBlockedError } from '@integrations/application/errors/egress-blocked.error';
import type {
  HookRequest,
  HookRequestsPort,
  RequestOnItsWay,
} from '@integrations/application/ports/hook-requests.port';
import type { StepResult } from '@integrations/application/ports/hook-runtime.port';
import type { HookSigningSecretsPort } from '@integrations/application/ports/hook-signing-secrets.port';
import type { HookTokensPort } from '@integrations/application/ports/hook-tokens.port';
import type { OutboundLimitsPort } from '@integrations/application/ports/outbound-limits.port';
import { withoutPasswords } from '@integrations/domain/services/address-without-password';
import { HookFailure } from '@integrations/domain/value-objects/hook-failure.vo';
import { HookReply } from '@integrations/domain/value-objects/hook-reply.vo';
import type { WaitingHookStep } from '@integrations/domain/value-objects/hook-step-outcome.vo';
import type { OutboundPolicy } from '@integrations/infrastructure/outbound/outbound-policy';
import { sendingHosts } from '@integrations/infrastructure/outbound/sending-hosts';
import { CAUSE_HEADER } from '@platform/http/cause-header';
import { causeOf, fieldOf } from '@platform/json/field-of';
import { signatureOf } from '@platform/outbound/standard-webhooks';
import type {
  NetworkCallsPort,
  NetworkRequest,
  NetworkResponse,
} from '@runs/application/ports/network-calls.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import {
  credentialsIn,
  isCredentialHeader,
} from '@shared-kernel/domain/credential-headers';
import { startOf } from '@shared-kernel/domain/cut';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import {
  type Redact,
  redactedIn,
  redacting,
} from '@shared-kernel/domain/secrets-in-text';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

type Fetch = typeof globalThis.fetch;

const NETWORK_TIMEOUT_MS = 2 * 60 * 1000;

// The whole answer decides about the event, so more of it is read than is stored.
const MAX_READ_BYTES = 1024 * 1024;

const MAX_STORED_BYTES = 16 * 1024;

const CUT_SHORT_NOTE =
  'The answer was longer than Spotlight reads. Spotlight does not know what the rest says.';

const noHostAnswered = ({ placement }: RequestOnItsWay): string =>
  `${sendingHosts(placement ?? RunnerPlacement.anywhere())} answered in time`;

interface Answered {
  readonly reply: HookReply;
  readonly error: string | null;
}

export interface HookRequestSettings {
  readonly callbackUrl: string;
  readonly policy: OutboundPolicy;
}

const PLAINLY: Readonly<Partial<Record<string, string>>> = {
  ECONNREFUSED: 'nothing answered there',
  ECONNRESET: 'the connection was cut off',
  ENOTFOUND: 'the host does not resolve',
  EAI_AGAIN: 'the host does not resolve',
  ETIMEDOUT: 'the connection timed out',
  CERT_HAS_EXPIRED: 'its certificate has expired',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'its certificate is not trusted',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'its certificate is not trusted',
};

const described = (error: unknown): string => {
  if (error instanceof Error && error.name === 'TimeoutError') {
    return 'it did not answer in time';
  }

  const cause = causeOf(error);
  const code = fieldOf(cause, 'code');
  const plainly = typeof code === 'string' ? PLAINLY[code] : undefined;

  if (nonEmpty(plainly)) {
    return plainly;
  }

  if (!(error instanceof Error)) {
    return String(error);
  }

  if (!(cause instanceof Error)) {
    return error.message;
  }

  const because =
    cause.message !== ''
      ? cause.message
      : typeof code === 'string' && code !== ''
        ? code
        : cause.name;

  return `${error.message}: ${because}`;
};

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

const storedBody = (text: string): unknown =>
  parsed(startOf(text, MAX_STORED_BYTES));

interface ReadAnswer {
  readonly bytes: Uint8Array;
  readonly isWhole: boolean;
}

const readUpTo = async (most: number, reply: Response): Promise<ReadAnswer> => {
  const reader = reply.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;

  try {
    while (reader && size <= most) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      chunks.push(value);
      size += value.length;
    }
  } finally {
    await reader?.cancel().catch(() => {});
  }

  return {
    bytes: Buffer.concat(chunks).subarray(0, most),
    isWhole: size <= most,
  };
};

// A character that the cut breaks is left out.
const startOfBytes = (text: string): string =>
  new TextDecoder().decode(
    new TextEncoder().encode(text).subarray(0, MAX_STORED_BYTES),
    { stream: true },
  );

// JSON can write any character by its number, and a secret with it.
const readable = (text: string, redact: Redact): unknown =>
  text.includes('\\u') ? redactedIn(redact, parsed(text)) : parsed(text);

const replyOf = (
  status: number,
  { bytes, isWhole }: ReadAnswer,
  redact: Redact,
): HookReply => {
  // Before it is cut, so that no part of a secret is left at the end.
  const text = redact(new TextDecoder().decode(bytes));

  if (!isWhole) {
    return HookReply.cutShort(status, startOfBytes(text));
  }

  const body = readable(text, redact);

  return HookReply.answered(
    status,
    body,
    bytes.length > MAX_STORED_BYTES ? startOfBytes(text) : body,
  );
};

const shownAddress = ({ url }: RequestOnItsWay): string | null =>
  url === null ? null : withoutPasswords(url);

const unansweredFor = (error: string, redact: Redact): Answered => ({
  reply: HookReply.unanswered(),
  // Whoever reports it may name the whole address.
  error: withoutPasswords(redact(error)),
});

const messageId = (hook: string, occurrence: string, step: string): string =>
  `msg_${createHash('sha256').update(`${hook}\u0000${occurrence}\u0000${step}`).digest('hex').slice(0, 32)}`;

const fromResponse = (response: NetworkResponse, redact: Redact): Answered =>
  response.status === 0
    ? unansweredFor(response.error ?? 'nothing answered there', redact)
    : {
        reply: replyOf(
          response.status,
          { bytes: response.body, isWhole: !response.mayBeCut },
          redact,
        ),
        error:
          response.error === null
            ? null
            : withoutPasswords(redact(response.error)),
      };

export class HookRequests implements HookRequestsPort {
  private readonly policy: OutboundPolicy;

  constructor(
    private readonly settings: HookRequestSettings,
    private readonly secrets: HookSigningSecretsPort,
    private readonly tokens: HookTokensPort,
    private readonly network: NetworkCallsPort,
    private readonly limits: OutboundLimitsPort,
    private readonly scope: WorkspaceOutboundScopePort,
    private readonly clock: ClockPort,
    private readonly fetch: Fetch = settings.policy.fetch,
  ) {
    this.policy = settings.policy;
  }

  async sent(
    request: HookRequest,
    callback: string,
    now: Date,
  ): Promise<StepResult> {
    const started = now;
    const workspace = request.instance.task.workspaceId.value;

    if (!request.fromNetwork && !(await this.limits.take(workspace))) {
      return this.notSent(
        request,
        HookFailure.overOutboundLimit(this.limits.perSecond),
        started,
      );
    }

    const headers = await this.headers(request, callback, started);

    if (headers instanceof HookFailure) {
      return this.notSent(request, headers, started);
    }

    if (request.fromNetwork) {
      return this.fromNetwork(request, headers, started);
    }

    try {
      return await this.scope.within(WorkspaceId.of(workspace), () =>
        this.sentFromHere(request, headers, started),
      );
    } catch (error) {
      if (!(error instanceof OutboundHostsUnreadError)) {
        throw error;
      }

      return this.notSent(
        request,
        HookFailure.hostsUnread(error.because),
        started,
      );
    }
  }

  private async sentFromHere(
    request: HookRequest,
    headers: Record<string, string>,
    started: Date,
  ): Promise<StepResult> {
    try {
      this.policy.allow(request.url);
    } catch (error) {
      if (!(error instanceof EgressBlockedError)) {
        throw error;
      }

      return this.notSent(
        request,
        HookFailure.refusedByPolicy(error.message),
        started,
      );
    }

    const redact = redacting(credentialsIn(headers));
    let answered: Answered;

    try {
      const reply = await this.fetch(request.url, {
        method: 'POST',
        headers,
        body: request.body,
        redirect: 'manual',
        signal: AbortSignal.timeout(
          Math.max(request.deadline.getTime() - started.getTime(), 1),
        ),
      });

      answered = {
        reply: replyOf(
          reply.status,
          await readUpTo(MAX_READ_BYTES, reply),
          redact,
        ),
        error: null,
      };
    } catch (error) {
      answered = unansweredFor(described(error), redact);
    }

    return this.resultOf(request, headers, answered, started, this.clock.now());
  }

  private async headers(
    request: HookRequest,
    callback: string,
    at: Date,
  ): Promise<Record<string, string> | HookFailure> {
    const { hook, instance } = request;
    const id = messageId(
      hook.id.value,
      instance.occurrence.value,
      request.step.value,
    );
    const timestamp = Math.floor(at.getTime() / 1000);
    const signed: Record<string, string> = {
      ...request.headers,
      'content-type': 'application/json',
      'user-agent': 'Spotlight-Hooks/1',
      'webhook-id': id,
      'webhook-timestamp': String(timestamp),
      'spotlight-hook': hook.key.value,
      'spotlight-callback-url': this.settings.callbackUrl,
      'spotlight-callback-token': callback,
      ...(instance.firing ? { [CAUSE_HEADER]: instance.firing.value } : {}),
    };

    if (request.signing?.kind === 'hmac') {
      const secret = await this.secrets.signingSecretOf(hook.id);

      if (!secret) {
        return HookFailure.withoutSigningSecret();
      }

      signed['webhook-signature'] = signatureOf(
        secret.key,
        id,
        timestamp,
        request.body,
      );
    }

    if (request.signing?.kind === 'oidc') {
      if (!this.tokens.signs) {
        return HookFailure.withoutTokenKey();
      }

      signed.authorization = `Bearer ${await this.tokens.signed({
        audience: request.signing.audience,
        subject: `hook:${instance.task.workspaceId.value}/${hook.teamId.value}/${hook.key.value}`,
        occurrence: instance.occurrence.value,
        message: id,
        bodyDigest: createHash('sha256')
          .update(request.body)
          .digest('base64url'),
      })}`;
    }

    return signed;
  }

  private async fromNetwork(
    request: HookRequest,
    headers: Record<string, string>,
    started: Date,
  ): Promise<StepResult> {
    const timeout =
      request.waitMode === 'wait'
        ? request.deadline
        : new Date(started.getTime() + NETWORK_TIMEOUT_MS);
    const networkRequest: NetworkRequest = {
      method: 'POST',
      url: request.url,
      headers,
      body: new TextEncoder().encode(request.body),
      timeoutMs: Math.max(
        Math.min(
          request.deadline.getTime() - started.getTime(),
          timeout.getTime() - started.getTime(),
        ),
        1_000,
      ),
      secrets: [],
      runners: request.placement.requiredLabels,
    };
    const call = await this.network.queue(
      request.instance.task.workspaceId.value,
      networkRequest,
      timeout,
    );

    if (request.waitMode === 'suspend') {
      return {
        outcome: {
          name: request.step,
          status: 'waiting',
          call,
          until: timeout,
        },
        denyReason: null,
        trace: null,
      };
    }

    const state = await this.network.answered(call, timeout);
    const redact = redacting(credentialsIn(headers));

    return this.resultOf(
      request,
      headers,
      state.kind === 'answered'
        ? fromResponse(state.response, redact)
        : unansweredFor(noHostAnswered(request), redact),
      started,
      this.clock.now(),
    );
  }

  async resumed(
    request: RequestOnItsWay,
    waiting: WaitingHookStep,
    now: Date,
  ): Promise<StepResult | null> {
    const state = await this.network.stateOf(waiting.call);

    if (state.kind === 'waiting') {
      return null;
    }

    if (state.kind !== 'answered') {
      return this.unanswered(request, now);
    }

    return this.resultOf(
      request,
      {},
      // The network call took out what it was sent with, when the answer came.
      fromResponse(state.response, redacting([])),
      new Date(now.getTime() - state.response.ms),
      now,
    );
  }

  unanswered(request: RequestOnItsWay, now: Date): StepResult {
    return this.resultOf(
      request,
      {},
      unansweredFor(noHostAnswered(request), redacting([])),
      now,
      now,
    );
  }

  private resultOf(
    request: RequestOnItsWay,
    headers: Record<string, string>,
    answered: Answered,
    started: Date,
    ended: Date,
  ): StepResult {
    const { reply } = answered;
    const target = shownAddress(request);
    const reason = nonEmpty(answered.error)
      ? `could not reach ${target ?? 'its address'}: ${answered.error}`
      : `was answered ${reply.status} by ${target ?? 'its address'}${reply.isWhole ? '' : ', but the answer was longer than Spotlight reads'}`;
    const failure = reply.failure(reason);
    const shown = Object.fromEntries(
      Object.entries(headers).filter(([name]) => !isCredentialHeader(name)),
    );

    return {
      outcome:
        failure === null
          ? { name: request.step, status: 'done', output: reply.kept }
          : {
              name: request.step,
              status: 'failed',
              code: failure.code,
              reason,
              output: reply.kept,
            },
      denyReason: reply.denyReason,
      trace: {
        hook: request.hook.key.value,
        step: request.step.value,
        kind: 'request',
        target: target ?? 'unknown address',
        request: {
          headers: shown,
          body: request.body === null ? null : storedBody(request.body),
        },
        response: answered.error ?? reply.kept,
        status: reply.status,
        failed: failure !== null,
        startedAt: started,
        ms: Math.max(ended.getTime() - started.getTime(), 0),
        note: reply.isWhole ? null : CUT_SHORT_NOTE,
      },
    };
  }

  notSent(
    request: HookRequest,
    failure: HookFailure,
    started: Date,
  ): StepResult {
    return {
      outcome: {
        name: request.step,
        status: 'failed',
        code: failure.code,
        reason: failure.reason,
        output: null,
      },
      denyReason: null,
      trace: {
        hook: request.hook.key.value,
        step: request.step.value,
        kind: 'request',
        target: withoutPasswords(request.url),
        request: { body: storedBody(request.body) },
        response: failure.reason,
        status: null,
        failed: true,
        startedAt: started,
        ms: 0,
        note: null,
      },
    };
  }
}
