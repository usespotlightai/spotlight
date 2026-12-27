import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SlackDisconnectingError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('Your agents are still leaving Slack. Please try again soon.');
    this.name = 'SlackDisconnectingError';
  }
}
