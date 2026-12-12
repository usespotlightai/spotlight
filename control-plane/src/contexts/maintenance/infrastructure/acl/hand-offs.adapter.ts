import type {
  LineHandOffRun,
  LineHandOffRuns,
  LineHandOffsPort,
  LineRunsPlace,
} from '@insights/application/ports/line-hand-offs.port';
import type {
  HandOffRuns,
  HandOffsPlace,
  HandOffsPort,
  SentBackRead,
  TaskRunsRead,
} from '@maintenance/application/ports/hand-offs.port';
import type { HandOffRun } from '@maintenance/domain/value-objects/hand-off-run';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

const placeOf = (place: HandOffsPlace): LineRunsPlace => ({
  workspaceId: place.workspaceId.value,
  teamId: place.teamId.value,
  lineId: place.lineId.value,
});

const handOffRunOf = (run: LineHandOffRun): HandOffRun => ({
  runId: RunId.of(run.runId),
  taskId: TaskId.of(run.taskId),
  stationId: StationId.of(run.stationId),
  beganAt: run.beganAt,
  passed: run.passed
    ? { to: StationId.of(run.passed.to), at: run.passed.at }
    : null,
  sentBackAt: run.sentBackAt,
  cameBack: run.cameBack,
});

const runsOf = (read: LineHandOffRuns): HandOffRuns => ({
  runs: read.runs.map(handOffRunOf),
  cut: read.cut,
});

export class HandOffs implements HandOffsPort {
  constructor(private readonly runs: LineHandOffsPort) {}

  async sentBack(
    place: HandOffsPlace,
    read: SentBackRead,
  ): Promise<HandOffRuns> {
    return runsOf(
      await this.runs.sentBack(placeOf(place), {
        stationId: read.stationId.value,
        from: read.from,
        until: read.until,
        cap: read.cap,
      }),
    );
  }

  async ofTasks(
    place: HandOffsPlace,
    read: TaskRunsRead,
  ): Promise<HandOffRuns> {
    return runsOf(
      await this.runs.ofTasks(placeOf(place), {
        taskIds: read.taskIds.map((each) => each.value),
        cap: read.cap,
      }),
    );
  }
}
