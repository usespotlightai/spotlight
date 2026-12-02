import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { FixChangesPort } from '@maintenance/application/ports/fix-changes.port';
import type { ChangedFile } from '@maintenance/domain/value-objects/config-source';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class FixChanges implements FixChangesPort {
  constructor(private readonly pullRequests: PullRequestPort) {}

  async changedIn(
    workspaceId: WorkspaceId,
    pullRequest: string,
  ): Promise<readonly ChangedFile[]> {
    const url = PullRequestUrl.of(pullRequest);
    const repository = url.repository;

    if (!repository) {
      return [];
    }

    const paths = await this.pullRequests.changedIn(
      workspaceId,
      repository,
      url,
    );

    return paths.map((path) => ({ repository: repository.value, path }));
  }
}
