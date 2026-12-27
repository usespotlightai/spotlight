import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class AgentVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(name: string) {
    super(`${name} was changed by someone else. Please reload and try again.`);
    this.name = 'AgentVersionConflictError';
  }
}
