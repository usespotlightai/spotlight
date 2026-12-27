import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class AgentAlreadyExistsError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(key: string) {
    super(
      `This team already has an agent with the key ${key}. Import the existing agent.`,
    );
    this.name = 'AgentAlreadyExistsError';
  }
}
