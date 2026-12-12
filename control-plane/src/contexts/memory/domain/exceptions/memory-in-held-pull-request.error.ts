import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';

export class MemoryInHeldPullRequestError extends DomainError {
  readonly kind = 'conflict' as const;

  constructor(readonly pullRequest: string) {
    super(
      `This memory is in pull request ${pullRequest}, which a person pushed commits to, so Spotlight no longer changes it. Remove the memory from the pull request by hand, or close the pull request.`,
    );
    this.name = 'MemoryInHeldPullRequestError';
  }
}
