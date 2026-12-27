import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class UnknownRunAttemptError extends DomainError {
  readonly kind = 'not-found' as const;

  constructor(runId: RunId, attempt: number) {
    super(`Run ${runId.value} has no attempt ${attempt}.`);
    this.name = 'UnknownRunAttemptError';
  }
}
