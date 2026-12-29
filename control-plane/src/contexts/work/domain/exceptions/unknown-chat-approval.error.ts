import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class UnknownChatApprovalError extends DomainError {
  readonly kind = 'not-found' as const;

  constructor(chat: string, position: number) {
    super(`Message ${position} of chat ${chat} asks for no approval.`);
    this.name = 'UnknownChatApprovalError';
  }
}
