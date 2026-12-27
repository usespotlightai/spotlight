import type {
  ReviewedTask,
  RunForReview,
  WorkPort,
} from '@change-review/application/ports/work.port';
import type {
  CheckedOutCommit,
  TurnCommits,
} from '@change-review/domain/services/reviewed-commit';
import { CommitSha } from '@change-review/domain/value-objects/commit-sha.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  CheckoutCommit,
  WorkRunLookupPort,
} from '@work/application/ports/work-run-lookup.port';
import type {
  TaskLookup,
  WorkTaskLookupPort,
} from '@work/application/ports/work-task-lookup.port';

const reviewed = (task: TaskLookup): ReviewedTask => ({
  id: task.id,
  workspaceId: task.workspaceId,
  teamId: task.teamId,
  pullRequests: task.pullRequests,
  openPullRequests: task.openPullRequests,
  reviewedPullRequest: task.reviewedPullRequest,
  reviewing: task.reviewedPullRequest !== null,
  currentRunId: task.currentRunId,
  working: task.working,
});

const checkedOut = ({ path, commit }: CheckoutCommit): CheckedOutCommit => ({
  folder: path,
  commit: CommitSha.parsed(commit),
});

export class Work implements WorkPort {
  constructor(
    private readonly work: WorkRunLookupPort,
    private readonly tasks: WorkTaskLookupPort,
  ) {}

  async run(runId: RunId): Promise<RunForReview | null> {
    const run = await this.work.run(runId);

    if (!run) {
      return null;
    }

    const placement = run.placement.keeping(WorkingCopyRequirement.any());

    return {
      id: run.id,
      workspaceId: run.workspaceId,
      taskId: run.taskId,
      checking:
        run.check !== null
          ? {
              command: run.check,
              setups: run.setups,
              placement,
            }
          : null,
      placement,
      working: run.working,
      attempt: run.attempt,
      orderedAt: run.orderedAt,
      decisions: run.decisions,
      trial: run.trial,
      isolated: run.isolated,
      checkouts: run.checkouts,
    };
  }

  async teamOfRun(runId: RunId): Promise<TeamId | null> {
    return (await this.work.contextOfRun(runId))?.teamId ?? null;
  }

  async commitsOfTurn(runId: RunId): Promise<TurnCommits | null> {
    const turn = await this.work.latestTurnOf(runId);

    return (
      turn && {
        startedAt: turn.startedAt,
        started: turn.began.map(checkedOut),
        ended: turn.ended.map(checkedOut),
      }
    );
  }

  async repositoriesOfRun(runId: RunId): Promise<readonly Repository[]> {
    return (await this.work.contextOfRun(runId))?.repositories ?? [];
  }

  async task(taskId: TaskId): Promise<ReviewedTask | null> {
    const task = await this.tasks.task(taskId);
    return task && reviewed(task);
  }

  async taskWithPullRequest(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
  ): Promise<ReviewedTask | null> {
    const task = await this.tasks.taskWithPullRequest(workspaceId, pullRequest);
    return task && reviewed(task);
  }
}
