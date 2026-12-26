import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class PullRequestRecordVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(pullRequest: string) {
    super(
      `Record of pull request ${pullRequest} has changed. Reload and try again.`,
    );
    this.name = 'PullRequestRecordVersionConflictError';
  }
}
