import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class SlackConnectionVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'Somebody else changed the Slack connection at the same time. Please try again.',
    );
    this.name = 'SlackConnectionVersionConflictError';
  }
}
