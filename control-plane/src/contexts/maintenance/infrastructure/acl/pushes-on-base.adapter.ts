import type { BranchPushesPort } from '@github/application/ports/branch-pushes.port';
import type {
  CorrectedAt,
  PushesOnBasePort,
} from '@maintenance/application/ports/pushes-on-base.port';
import type { TaskBranch } from '@maintenance/application/ports/work.port';
import type { PushOnBase } from '@maintenance/domain/services/outside-cause';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class PushesOnBase implements PushesOnBasePort {
  constructor(private readonly pushes: BranchPushesPort) {}

  async of(
    workspaceId: WorkspaceId,
    pullRequests: readonly string[],
    heads: readonly string[],
    correctedAt: CorrectedAt,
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
          correctedAt,
        ),
      ),
    );

    return allKnown(found);
  }

  async onBranch(
    workspaceId: WorkspaceId,
    branch: TaskBranch,
    heads: readonly string[],
    correctedAt: CorrectedAt,
  ): Promise<readonly PushOnBase[] | null> {
    if (heads.length === 0) {
      return [];
    }

    return allKnown(
      await Promise.all(
        branch.repositories.map((each) =>
          this.pushes.onBranch(
            workspaceId,
            {
              repository: Repository.of(each),
              branch: branch.name,
              base: branch.base,
            },
            heads,
            correctedAt,
          ),
        ),
      ),
    );
  }
}

const allKnown = (
  found: readonly (readonly PushOnBase[] | null)[],
): readonly PushOnBase[] | null => {
  const known = found.filter((each) => each !== null);

  return known.length === found.length ? known.flat() : null;
};
