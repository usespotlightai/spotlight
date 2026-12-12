import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

interface StationHandOff {
  readonly to: StationId;
  readonly at: Date;
}

export interface HandOffRun {
  readonly runId: RunId;
  readonly taskId: TaskId;
  readonly stationId: StationId;
  readonly beganAt: Date;
  readonly passed: StationHandOff | null;
  readonly sentBackAt: Date | null;
  // Whether its work came back to its station, as Insights' station-success rule answers it: never for a send-back with a cause outside the run.
  readonly cameBack: boolean;
}

export interface SendBackReason {
  readonly runId: RunId;
  readonly text: string;
}
