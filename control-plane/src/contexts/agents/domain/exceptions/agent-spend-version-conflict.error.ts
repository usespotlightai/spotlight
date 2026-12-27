import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class AgentSpendVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'What the agent spent was changed at the same time. Please try again.',
    );
    this.name = 'AgentSpendVersionConflictError';
  }
}
