import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NoticeVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(id: string) {
    super(`Notice ${id} has changed. Reload and try again.`);
    this.name = 'NoticeVersionConflictError';
  }
}
