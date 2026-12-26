import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NoticeAutoResolveError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(noticeId: string) {
    super(
      `Notice ${noticeId} resolves automatically when the underlying issue is resolved. You can’t resolve or reopen it manually.`,
    );
    this.name = 'NoticeAutoResolveError';
  }
}
