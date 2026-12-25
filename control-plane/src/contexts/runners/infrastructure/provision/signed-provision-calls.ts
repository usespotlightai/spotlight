import type { WorkspaceOutboundScopePort } from '@identity/application/ports/workspace-outbound-scope.port';
import { failureOf } from '@platform/outbound/outbound-failure';
import {
  OutboundBlockedError,
  type OutboundGuard,
} from '@platform/outbound/outbound-guard';
import { signatureOf } from '@platform/outbound/standard-webhooks';
import type {
  ProvisionAnswer,
  ProvisionCall,
  ProvisionCallsPort,
} from '@runners/application/ports/provision-calls.port';
import { startOf } from '@shared-kernel/domain/cut';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

type Fetch = typeof globalThis.fetch;

const TIMEOUT_MS = 10_000;

const MAX_DETAIL = 500;

const UNPROCESSABLE = 422;

const TOO_MANY_REQUESTS = 429;

// The body {"type": "<type>", "reason": "<text>"} says more than the status alone. A 422 declines the work only with work.declined: another 422 stays an HTTP error, so older provision endpoints keep their retries. A 429 holds only the work with the same image with work.not-ready: another 429 says that the whole pool is full.
const reasonIn = (
  text: string,
  expected: 'work.declined' | 'work.not-ready',
): string | null => {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  if (typeof parsed !== 'object' || parsed === null) {
    return null;
  }

  const { type, reason } = parsed as { type?: unknown; reason?: unknown };

  if (type !== expected || typeof reason !== 'string') {
    return null;
  }

  return startOf(reason.trim(), MAX_DETAIL) || null;
};

const HTTP_DATE =
  /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

// Retry-After is a number of seconds or an HTTP date, read against the answer's own Date when it has one.
const retryAfterMsOf = (answered: Response): number | null => {
  const given = answered.headers.get('retry-after')?.trim();

  if (given === undefined || given === '') {
    return null;
  }

  if (/^\d+$/.test(given)) {
    return Number(given) * 1000;
  }

  // Only an HTTP date, as in "Sun, 20 Dec 2026 20:00:45 GMT": Date.parse also takes values such as "1.5".
  const until = HTTP_DATE.test(given) ? Date.parse(given) : Number.NaN;

  if (Number.isNaN(until)) {
    return null;
  }

  const sent = Date.parse(answered.headers.get('date') ?? '');

  return Math.max(0, until - (Number.isNaN(sent) ? Date.now() : sent));
};

export interface ProvisionSettings {
  readonly spotlightUrl: string;
  readonly guard: OutboundGuard;
  readonly scope: WorkspaceOutboundScopePort;
}

const bodyOf = (call: ProvisionCall, spotlightUrl: string): string =>
  JSON.stringify({
    type: 'work.provision',
    timestamp: call.at.toISOString(),
    data: {
      ...call.tags,
      kind: call.work.kind,
      runId: call.work.kind === 'diff' ? null : call.work.runId,
      stackId: call.work.kind === 'check' ? call.work.stackId : null,
      diffId: call.work.kind === 'diff' ? call.work.diffId : null,
      workspaceId: call.workspaceId,
      pool: call.pool,
      labels: call.labels,
      image: call.image,
      runner: {
        id: call.runnerId,
        token: call.token,
        egress: call.egress
          ? {
              url: call.egress.url,
              credential: call.egress.credential,
              traffic: call.egress.traffic,
            }
          : null,
      },
      spotlightUrl,
      claimBy: call.claimBy.toISOString(),
    },
  });

export class SignedProvisionCalls implements ProvisionCallsPort {
  constructor(
    private readonly settings: ProvisionSettings,
    private readonly fetch: Fetch = settings.guard.fetch,
  ) {}

  // A call to a provisioner of the deployment goes out under the deployment's allow-list only. A call to a provisioner of a workspace goes out under the workspace's list too.
  call(call: ProvisionCall): Promise<ProvisionAnswer> {
    if (call.owner === 'deployment') {
      return this.callInScope(call);
    }

    return this.settings.scope.within(WorkspaceId.of(call.workspaceId), () =>
      this.callInScope(call),
    );
  }

  private async callInScope(call: ProvisionCall): Promise<ProvisionAnswer> {
    try {
      this.settings.guard.check(call.url.value);
    } catch (error) {
      return {
        outcome: 'not-allowed',
        detail:
          error instanceof OutboundBlockedError && error.scoped
            ? `This workspace’s outbound allow-list doesn’t include ${call.url.hostname}.`
            : `This deployment’s outbound allow-list doesn’t include ${call.url.hostname}.`,
      };
    }

    const timestamp = Math.floor(call.at.getTime() / 1000);
    const body = bodyOf(call, this.settings.spotlightUrl);

    let answered: Response;

    try {
      answered = await this.fetch(call.url.value, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'webhook-id': call.messageId,
          'webhook-timestamp': String(timestamp),
          'webhook-signature': signatureOf(
            call.secret.key,
            call.messageId,
            timestamp,
            body,
          ),
        },
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      if (error instanceof OutboundBlockedError) {
        return { outcome: 'not-allowed', detail: error.message };
      }

      return { outcome: 'unreachable', detail: failureOf(error) };
    }

    const text = await answered.text().catch(() => '');
    const response = startOf(text, MAX_DETAIL);

    if (answered.status >= 200 && answered.status < 300) {
      return { outcome: 'accepted' };
    }

    if (answered.status === TOO_MANY_REQUESTS) {
      const retryAfterMs = retryAfterMsOf(answered);
      const notReady = reasonIn(text, 'work.not-ready');

      return nonEmpty(notReady)
        ? { outcome: 'not-ready', detail: notReady, retryAfterMs }
        : { outcome: 'full', retryAfterMs };
    }

    const reason =
      answered.status === UNPROCESSABLE
        ? reasonIn(text, 'work.declined')
        : null;

    if (nonEmpty(reason)) {
      return { outcome: 'declined', detail: reason };
    }

    return {
      outcome: 'http-error',
      detail: `Provision URL answered ${answered.status}.${response ? ` Response: ${response}` : ''}`,
    };
  }
}
