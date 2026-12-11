import type { BranchPushesPort } from '@github/application/ports/branch-pushes.port';
import type { PushesOnBasePort } from '@maintenance/application/ports/pushes-on-base.port';
import type { PushOnBase } from '@maintenance/domain/services/outside-cause';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class PushesOnBase implements PushesOnBasePort {
  constructor(private readonly pushes: BranchPushesPort) {}

  async of(
    workspaceId: WorkspaceId,
    pullRequests: readonly string[],
    heads: readonly string[],
    until: Date,
    startedAt: Date | null,
  ): Promise<readonly PushOnBase[] | null> {
    if (heads.length === 0) {
      return [];
    }

    const found = await Promise.all(
      pullRequests.map((each) =>
        this.pushes.onBase(
          workspaceId,
          PullRequestUrl.of(each),
          heads,
          until,
          startedAt,
        ),
      ),
    );

    const known = found.filter((each) => each !== null);

    return known.length === found.length ? known.flat() : null;
  }
}
