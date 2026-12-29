import { InstallationRefusedError } from '@github/application/errors/installation-refused.error';
import { NoGitHubInstallationError } from '@github/application/errors/no-github-installation.error';
import type { BranchPushesPort } from '@github/application/ports/branch-pushes.port';
import { NoRepositoryAccessError } from '@maintenance/application/errors/no-repository-access.error';
import type {
  CorrectedAt,
  PushesOnBasePort,
} from '@maintenance/application/ports/pushes-on-base.port';
import type { TaskBranch } from '@maintenance/application/ports/work.port';
import type {
  PushOnBase,
  RepositoryPushes,
} from '@maintenance/domain/services/outside-cause';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const REFUSED: ReadonlySet<number> = new Set([401, 403]);

export class PushesOnBase implements PushesOnBasePort {
  constructor(private readonly pushes: BranchPushesPort) {}

  async of(
    workspaceId: WorkspaceId,
    pullRequests: readonly string[],
    heads: readonly string[],
    correctedAt: CorrectedAt,
  ): Promise<readonly RepositoryPushes[]> {
    if (heads.length === 0) {
      return [];
    }

    return Promise.all(
      pullRequests.flatMap((each) => {
        const url = PullRequestUrl.of(each);

        return url.repository
          ? [
              answered(
                url.repository,
                this.pushes.onBase(workspaceId, url, heads, correctedAt),
              ),
            ]
          : [];
      }),
    );
  }

  async onBranch(
    workspaceId: WorkspaceId,
    branch: TaskBranch,
    heads: readonly string[],
    correctedAt: CorrectedAt,
  ): Promise<readonly RepositoryPushes[]> {
    if (heads.length === 0) {
      return [];
    }

    return Promise.all(
      branch.repositories.map((each) => {
        const repository = Repository.of(each);

        return answered(
          repository,
          this.pushes.onBranch(
            workspaceId,
            { repository, branch: branch.name, base: branch.base },
            heads,
            correctedAt,
          ),
        );
      }),
    );
  }
}

// A failure GitHub may recover from is thrown.
const answered = async (
  repository: Repository,
  reading: Promise<readonly PushOnBase[] | null>,
): Promise<RepositoryPushes> => {
  try {
    const pushes = await reading;

    return pushes === null
      ? { kind: 'unknown', repository }
      : { kind: 'read', repository, pushes };
  } catch (error) {
    if (
      error instanceof NoGitHubInstallationError ||
      error instanceof InstallationRefusedError
    ) {
      throw new NoRepositoryAccessError(error);
    }

    if (!(error instanceof UpstreamError) || error.retryable) {
      throw error;
    }

    return {
      kind:
        error.status !== null && REFUSED.has(error.status) ? 'refused' : 'gone',
      repository,
    };
  }
};
