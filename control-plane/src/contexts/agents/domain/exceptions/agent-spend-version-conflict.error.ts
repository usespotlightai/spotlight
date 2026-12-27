import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class AgentSpendVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('The agent’s spend changed while saving. Try again.');
    this.name = 'AgentSpendVersionConflictError';
  }
}
