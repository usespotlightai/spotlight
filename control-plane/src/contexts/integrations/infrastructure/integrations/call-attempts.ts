import { OutboundLimitReachedError } from '@integrations/application/errors/outbound-limit-reached.error';
import type {
  CallAttempt,
  ToolAnswer,
} from '@integrations/application/ports/integration-runtime.port';
import type { CallFailureFact } from '@integrations/domain/value-objects/hook-failure.vo';
import type { MeteredUsage } from '@integrations/domain/value-objects/metered-usage.vo';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export class MeteredCallFailure extends Error {
  constructor(
    readonly failure: unknown,
    readonly usage: MeteredUsage,
  ) {
    super(reasonOf(failure));
    this.name = 'MeteredCallFailure';
  }
}

const failedWith = (error: unknown): CallAttempt =>
  error instanceof MeteredCallFailure
    ? { kind: 'failed', fact: factOf(error.failure), usage: error.usage }
    : { kind: 'failed', fact: factOf(error), usage: null };

const factOf = (error: unknown): CallFailureFact => {
  if (
    (error instanceof ApplicationError || error instanceof DomainError) &&
    error.kind === 'not-allowed'
  ) {
    return { kind: 'blocked', reason: error.message };
  }

  if (error instanceof OutboundLimitReachedError) {
    return { kind: 'over-outbound-limit', perSecond: error.perSecond };
  }

  if (error instanceof UpstreamError) {
    return {
      kind: 'upstream',
      status: error.status,
      transient: error.retryable,
      reason: error.message,
    };
  }

  return { kind: 'unknown', reason: reasonOf(error) };
};

const TIMED_OUT = Symbol('timed out');

const usageOf = (answer: ToolAnswer): MeteredUsage | null => answer.usage;

const failedUsageOf = (error: unknown): MeteredUsage | null =>
  error instanceof MeteredCallFailure ? error.usage : null;

export const attempted = async (
  calling: () => Promise<ToolAnswer>,
  withinMs: number | null,
): Promise<CallAttempt> => {
  if (withinMs === null) {
    try {
      return { kind: 'answered', ...(await calling()) };
    } catch (error) {
      return failedWith(error);
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), Math.max(withinMs, 0));
  });

  try {
    const answering = calling();
    const answer = await Promise.race([answering, deadline]);

    return answer === TIMED_OUT
      ? { kind: 'timed-out', late: answering.then(usageOf, failedUsageOf) }
      : { kind: 'answered', ...answer };
  } catch (error) {
    return failedWith(error);
  } finally {
    clearTimeout(timer);
  }
};
