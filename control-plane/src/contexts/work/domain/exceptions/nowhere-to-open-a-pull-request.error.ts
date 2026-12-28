import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class NowhereToOpenAPullRequestError extends DomainError {
  readonly kind = 'invalid' as const;

  constructor(reason: string) {
    super(`Can’t open a pull request from this chat. Reason: ${reason}`);
    this.name = 'NowhereToOpenAPullRequestError';
  }
}
