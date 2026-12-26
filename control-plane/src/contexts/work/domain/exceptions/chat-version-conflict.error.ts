import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class ChatVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(chatId: string) {
    super(`Chat ${chatId} has changed. Reload and try again.`);
    this.name = 'ChatVersionConflictError';
  }
}
