import type { PushesOnBasePort } from '@maintenance/application/ports/pushes-on-base.port';
import type {
  CorrectedTask,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import {
  type OutsideCause,
  outsideCauseOf,
} from '@maintenance/domain/services/outside-cause';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

// Whether a send-back of the run's work comes only of its base moving after the run pushed, by commit order.
export class BaseMovedCauses {
  constructor(
    private readonly work: Pick<WorkPort, 'producingRuns'>,
    private readonly pushes: PushesOnBasePort,
  ) {}

  async of(task: CorrectedTask, runId: RunId): Promise<OutsideCause | null> {
    if (task.pullRequests.length === 0) {
      return null;
    }

    const run = (await this.work.producingRuns(task.id)).find((each) =>
      each.runId.equals(runId),
    );
    const heads = run?.heads.map((each) => each.ended) ?? [];

    return outsideCauseOf(
      heads,
      await this.pushes.of(
        task.workspaceId,
        task.pullRequests.map((each) => each.url),
        heads,
      ),
    );
  }
}
