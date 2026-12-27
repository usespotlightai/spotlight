import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SlackAppBeingCreatedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(agentId: string) {
    super(`The Slack app of agent ${agentId} is being created already.`);
    this.name = 'SlackAppBeingCreatedError';
  }
}
