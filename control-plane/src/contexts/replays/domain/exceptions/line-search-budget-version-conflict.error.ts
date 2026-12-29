import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

export class LineSearchBudgetVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(lineId: LineId) {
    super(`The search budget for line ${lineId.value} has changed. Try again.`);
    this.name = 'LineSearchBudgetVersionConflictError';
  }
}
