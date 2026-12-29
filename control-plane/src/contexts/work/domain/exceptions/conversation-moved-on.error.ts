import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ConversationMovedOnError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor() {
    super(
      'Something new came in before the message. Read it, then send again.',
    );
    this.name = 'ConversationMovedOnError';
  }
}
