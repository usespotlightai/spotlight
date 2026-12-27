import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SlackUnavailableError extends DomainError {
  readonly kind = 'not-found' as const;

  constructor() {
    super('This Spotlight has no Slack app to connect with.');
    this.name = 'SlackUnavailableError';
  }
}
