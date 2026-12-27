import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class TeamAgentsFullError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(most: number) {
    super(`A team can have ${most} agents. Please delete one first.`);
    this.name = 'TeamAgentsFullError';
  }
}
