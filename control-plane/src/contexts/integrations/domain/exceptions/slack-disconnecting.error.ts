import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SlackDisconnectingError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('Your agents are still leaving Slack. Try again shortly.');
    this.name = 'SlackDisconnectingError';
  }
}
