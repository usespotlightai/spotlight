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
}

export interface SendBackReason {
  readonly runId: RunId;
  readonly text: string;
}
