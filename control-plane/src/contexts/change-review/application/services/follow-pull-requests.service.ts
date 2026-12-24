import type {
  ReviewedTask,
  WorkPort,
} from '@change-review/application/ports/work.port';
import type { DecisionSet } from '@change-review/domain/aggregates/decision-set.aggregate';
import type { DecisionSetRepository } from '@change-review/domain/repositories/decision-set.repository';
import { keepsDecisions } from '@change-review/domain/services/decision-policy';
import { DecisionMerge } from '@change-review/domain/value-objects/decision-merge.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface ClosedPullRequest {
  readonly workspaceId: WorkspaceId;
  readonly pullRequest: PullRequestUrl;
  readonly repository: Repository;
  readonly merge: { readonly commit: string } | null;
  readonly closedAt: Date | null;
  // Its place among the closes and reopenings of the pull request, as the GitHub context tells it.
  readonly stateAt: Date | null;
}

export interface ReopenedPullRequest {
  readonly workspaceId: WorkspaceId;
  readonly pullRequest: PullRequestUrl;
  readonly stateAt: Date | null;
}

// Keeps the decisions of a task in step with its pull requests: they merge with one, are withdrawn with one that closes unmerged, and come back when it reopens.
export class FollowPullRequests {
  constructor(
    private readonly work: WorkPort,
    private readonly sets: DecisionSetRepository,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  closed(closed: ClosedPullRequest): Promise<void> {
    const at = closed.closedAt ?? this.clock.now();

    return this.changed(closed, (set, task) =>
      closed.merge
        ? set.merge(
            closed.pullRequest,
            DecisionMerge.of({
              repository: closed.repository,
              commit: closed.merge.commit,
              at,
            }),
          )
        : set.closedUnmerged(
            closed.pullRequest,
            at,
            task,
            closed.stateAt ?? at,
          ),
    );
  }

  reopened(reopened: ReopenedPullRequest): Promise<void> {
    return this.changed(reopened, (set) =>
      set.reopened(reopened.pullRequest, reopened.stateAt),
    );
  }

  private async changed(
    of: Pick<ClosedPullRequest, 'workspaceId' | 'pullRequest'>,
    change: (set: DecisionSet, task: ReviewedTask) => DecisionSet,
  ): Promise<void> {
    const task = await this.work.taskWithPullRequest(
      of.workspaceId,
      of.pullRequest,
    );

    if (!task || !keepsDecisions(task)) {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const set = await this.sets.forTask(task.id);
      const next = set && change(set, task);

      if (next && next !== set) {
        await this.sets.save(next);
      }
    });
  }
}
