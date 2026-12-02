import type { StationWindowRunsPort } from '@insights/application/ports/station-window-runs.port';
import type {
  StationRun,
  StationRunsPort,
  StationRunsRead,
} from '@maintenance/application/ports/station-runs.port';
import type { UsageRunsPlace } from '@maintenance/application/ports/usage-runs.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export class StationRuns implements StationRunsPort {
  constructor(private readonly runs: StationWindowRunsPort) {}

  async between(
    place: UsageRunsPlace,
    read: StationRunsRead,
  ): Promise<readonly StationRun[]> {
    const runs = await this.runs.between(
      {
        workspaceId: place.workspaceId.value,
        teamId: place.teamId.value,
        stationId: place.stationId.value,
      },
      read,
    );

    return runs.map((each) => ({
      runId: RunId.of(each.runId),
      taskId: TaskId.of(each.taskId),
      beganAt: each.beganAt,
      fingerprint: each.fingerprint,
      agentFingerprint: each.agentFingerprint,
    }));
  }
}
