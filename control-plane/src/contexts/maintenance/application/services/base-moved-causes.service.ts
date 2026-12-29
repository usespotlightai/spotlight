import type {
  CorrectedAt,
  PushesOnBasePort,
} from '@maintenance/application/ports/pushes-on-base.port';
import type {
  CorrectedTask,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import {
  type CauseRead,
  causeReadOf,
  NONE_ANSWERED,
} from '@maintenance/domain/services/outside-cause';
import { stampedByGitHub } from '@maintenance/domain/value-objects/correction-source';

// Whether a send-back of the run's work comes of its base moving after the run pushed it, by commit order, whatever either clock says. Read on the task's pull requests, or on its branch before it has one. A failure GitHub may recover from is thrown, to be read again.
export class BaseMovedCauses {
  constructor(
    private readonly work: Pick<WorkPort, 'producingRuns' | 'branchOf'>,
    private readonly pushes: PushesOnBasePort,
  ) {}

  async of(
    task: CorrectedTask,
    correction: Pick<Correction, 'runId' | 'at' | 'source'>,
  ): Promise<CauseRead> {
    // An agent's review sends work back before it opens the pull request: the task's branch is read then (R11-P3-58).
    const branch =
      task.pullRequests.length === 0 ? await this.work.branchOf(task.id) : null;

    if (
      task.pullRequests.length === 0 &&
      (branch === null || branch.repositories.length === 0)
    ) {
      return { kind: 'read', cause: null, repositories: NONE_ANSWERED };
    }

    const run = (await this.work.producingRuns(task.id)).find((each) =>
      each.runId.equals(correction.runId),
    );
    // Only heads the run moved: one it left as it found it was pushed before it started.
    const heads =
      run?.heads
        .filter((each) => each.ended !== each.started)
        .map((each) => each.ended) ?? [];

    const correctedAt: CorrectedAt = stampedByGitHub(correction.source)
      ? { onGitHub: correction.at }
      : {
          afterRunStartMs: run
            ? correction.at.getTime() - run.orderedAt.getTime()
            : null,
        };
    const answers = branch
      ? await this.pushes.onBranch(task.workspaceId, branch, heads, correctedAt)
      : await this.pushes.of(
          task.workspaceId,
          task.pullRequests.map((each) => each.url),
          heads,
          correctedAt,
        );

    return causeReadOf(heads, answers);
  }
}
