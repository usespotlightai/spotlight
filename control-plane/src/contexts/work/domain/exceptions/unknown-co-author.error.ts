import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class UnknownCoAuthorError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(userId: string) {
    super(
      `Co-author ${userId} doesn’t have access to this workspace and can’t be listed as a draft author.`,
    );
    this.name = 'UnknownCoAuthorError';
  }
}
