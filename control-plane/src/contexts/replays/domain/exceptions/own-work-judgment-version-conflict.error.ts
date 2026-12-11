import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class OwnWorkJudgmentVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(original: RunId) {
    super(
      `The judging of run ${original.value}'s own work changed since it was loaded. Please try again.`,
    );
    this.name = 'OwnWorkJudgmentVersionConflictError';
  }
}
