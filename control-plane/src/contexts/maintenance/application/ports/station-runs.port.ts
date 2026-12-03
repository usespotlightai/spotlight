import type { UsageRunsPlace } from '@maintenance/application/ports/usage-runs.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export const STATION_RUNS = Symbol('MAINTENANCE_STATION_RUNS');

export interface StationRun {
  readonly runId: RunId;
  readonly taskId: TaskId;
  readonly beganAt: Date;
  // The fingerprint of the run's whole station config, and of the part its agent reads.
  readonly fingerprint: string | null;
  readonly agentFingerprint: string | null;
}

export interface StationRunsRead {
  readonly after: Date;
  readonly until: Date;
  readonly count: number;
}

export interface StationRunsPort {
  between(
    place: UsageRunsPlace,
    read: StationRunsRead,
  ): Promise<readonly StationRun[]>;
}
