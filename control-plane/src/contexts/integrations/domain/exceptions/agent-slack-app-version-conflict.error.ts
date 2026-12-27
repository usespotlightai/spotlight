import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class AgentSlackAppVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(agentId: string) {
    super(`The Slack app of agent ${agentId} was changed at the same time.`);
    this.name = 'AgentSlackAppVersionConflictError';
  }
}
