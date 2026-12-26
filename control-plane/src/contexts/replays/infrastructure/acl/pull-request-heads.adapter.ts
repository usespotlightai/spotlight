import type { BranchActivityPort } from '@github/application/ports/branch-activity.port';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { PullRequestHeadsPort } from '@replays/application/ports/pull-request-heads.port';
import type { PullRequestHead } from '@replays/domain/value-objects/asked-push.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A check waits for the answer, and starts without it.
const ANSWER_WITHIN_MS = 5000;

const inTime = async <T>(answer: Promise<T>): Promise<T> => {
  let waiting: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      answer,
      new Promise<never>((_resolve, reject) => {
        waiting = setTimeout(
          () => reject(new Error('GitHub took too long to answer')),
          ANSWER_WITHIN_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(waiting);
  }
};

export class PullRequestHeads implements PullRequestHeadsPort {
  constructor(
    private readonly pullRequests: PullRequestPort,
    private readonly branches: BranchActivityPort,
  ) {}

  async headOf(
    workspaceId: WorkspaceId,
    pullRequest: { readonly repository: Repository; readonly number: number },
  ): Promise<PullRequestHead | null> {
    const { head, mergeCommit } = await inTime(
      this.pullRequests.statusOf({ workspaceId, ...pullRequest }),
    );

    return head === null ? null : { commit: head, merged: mergeCommit };
  }

  async lastSharedBy(
    workspaceId: WorkspaceId,
    repository: Repository,
    head: string,
    commit: string,
  ): Promise<string | null> {
    const { mergeBase } = await inTime(
      this.branches.compared(workspaceId, repository, head, commit),
    );

    return mergeBase;
  }
}
