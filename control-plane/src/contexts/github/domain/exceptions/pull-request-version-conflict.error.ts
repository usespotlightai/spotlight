import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class PullRequestVersionConflictError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(pullRequest: string) {
    super(`Pull request ${pullRequest} has changed. Reload and try again.`);
    this.name = 'PullRequestVersionConflictError';
  }
}
