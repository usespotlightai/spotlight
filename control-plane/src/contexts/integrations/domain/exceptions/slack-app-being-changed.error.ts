import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SlackAppBeingChangedError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(agentId: string) {
    super(`The Slack app of agent ${agentId} is being changed already.`);
    this.name = 'SlackAppBeingChangedError';
  }
}
