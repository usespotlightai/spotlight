import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SlackConnectionVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super('The Slack connection changed while saving. Try again.');
    this.name = 'SlackConnectionVersionConflictError';
  }
}
