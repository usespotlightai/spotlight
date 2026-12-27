import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class AgentNameTakenError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(readonly agentName: string) {
    super(
      `This workspace already has an agent called ${agentName}. Please choose another name.`,
    );
    this.name = 'AgentNameTakenError';
  }
}
