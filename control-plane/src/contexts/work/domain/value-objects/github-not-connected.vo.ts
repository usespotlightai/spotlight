import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

// A run that would check out repositories in a workspace that has not connected GitHub, so Spotlight can't fetch them.
export class GitHubNotConnected {
  readonly code = 'workspace_has_no_github';

  private constructor(readonly repositories: readonly Repository[]) {}

  static of(repositories: readonly Repository[]): GitHubNotConnected {
    return new GitHubNotConnected(repositories);
  }
}
