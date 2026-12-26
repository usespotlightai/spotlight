import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MemoryInHeldPullRequestError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(readonly pullRequest: string) {
    super(
      `Someone pushed commits to pull request ${pullRequest}, so Spotlight has stopped updating it. Remove this memory from the pull request manually or close the pull request.`,
    );
    this.name = 'MemoryInHeldPullRequestError';
  }
}
