import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class AgentAlreadyExistsError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(key: string) {
    super(
      `The team already has an agent with the key ${key}. Please import it instead.`,
    );
    this.name = 'AgentAlreadyExistsError';
  }
}
