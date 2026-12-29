import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class UnknownChatAgentError extends DomainError {
  readonly kind = 'not-found' as const;

  constructor(id: string) {
    super(`Agent ${id} not found.`);
    this.name = 'UnknownChatAgentError';
  }
}
