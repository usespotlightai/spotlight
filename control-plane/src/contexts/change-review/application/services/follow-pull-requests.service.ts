import type {
  ReviewedTask,
  WorkPort,
} from '@change-review/application/ports/work.port';
import { DecisionSet } from '@change-review/domain/aggregates/decision-set.aggregate';
import type { DecisionSetRepository } from '@change-review/domain/repositories/decision-set.repository';
import { keepsDecisions } from '@change-review/domain/services/decision-policy';
import { DecisionMerge } from '@change-review/domain/value-objects/decision-merge.vo';
import { DecisionSetId } from '@change-review/domain/value-objects/decision-set-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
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
  // Its place among the closes and reopenings of the pull request, as the GitHub context tells it. Null in an event of an older version.
  readonly stateAt: Date | null;
}

export interface ReopenedPullRequest {
  readonly workspaceId: WorkspaceId;
  readonly pullRequest: PullRequestUrl;
  readonly reopenedAt: Date | null;
  readonly stateAt: Date | null;
}

// Keeps the decisions of a task in step with its pull requests: they merge with one, are withdrawn with one that closes unmerged, and come back when it reopens. A task without decisions follows them too, so what it records later is not taken for theirs.
export class FollowPullRequests {
  constructor(
    private readonly work: WorkPort,
    private readonly sets: DecisionSetRepository,
    private readonly transaction: TransactionPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
  ) {}

  closed(closed: ClosedPullRequest): Promise<void> {
    const close = this.placed(closed.closedAt, closed.stateAt);

    return this.changed(closed, (set, task) =>
      closed.merge
        ? set.merge(
            closed.pullRequest,
            DecisionMerge.of({
              repository: closed.repository,
              commit: closed.merge.commit,
              at: close.at,
            }),
          )
        : set.closedUnmerged(closed.pullRequest, close, task),
    );
  }

  reopened(reopened: ReopenedPullRequest): Promise<void> {
    const { stateAt } = this.placed(reopened.reopenedAt, reopened.stateAt);

    return this.changed(reopened, (set) =>
      set.reopened(reopened.pullRequest, stateAt),
    );
  }

  // Either time stands in for the other, and the clock for both.
  private placed(
    at: Date | null,
    stateAt: Date | null,
  ): { readonly at: Date; readonly stateAt: Date } {
    const known = at ?? stateAt ?? this.clock.now();

    return { at: known, stateAt: stateAt ?? known };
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
      const found = await this.sets.forTask(task.id);
      const set =
        found ??
        DecisionSet.open({
          id: DecisionSetId.of(this.ids.generate()),
          taskId: task.id,
          workspaceId: task.workspaceId,
        });
      const next = change(set, task);

      if (next !== set) {
        await (found ? this.sets.save(next) : this.sets.add(next));
      }
    });
  }
}
