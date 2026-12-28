import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type {
  FixChangesDto,
  FixChangesPort,
} from '@maintenance/application/ports/fix-changes.port';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class FixChanges implements FixChangesPort {
  constructor(private readonly pullRequests: PullRequestPort) {}

  async changedIn(
    workspaceId: WorkspaceId,
    pullRequest: string,
  ): Promise<FixChangesDto> {
    const url = PullRequestUrl.of(pullRequest);
    const repository = url.repository;

    if (!repository) {
      return { files: [], complete: true };
    }

    const { paths, complete } = await this.pullRequests.changedIn(
      workspaceId,
      repository,
      url,
    );

    return {
      files: paths.map((path) => ({ repository: repository.value, path })),
      complete,
    };
  }
}
