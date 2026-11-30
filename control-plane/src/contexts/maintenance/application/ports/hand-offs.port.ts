import type { HandOffRun } from '@maintenance/domain/value-objects/hand-off-run';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const HAND_OFFS = Symbol('MAINTENANCE_HAND_OFFS');

export interface HandOffsPlace {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
}

export interface SentBackRead {
  readonly stationId: StationId;
  readonly from: Date;
  readonly until: Date;
  readonly cap: number;
}

export interface TaskRunsRead {
  readonly taskIds: readonly TaskId[];
  readonly cap: number;
}

export interface HandOffRuns {
  readonly runs: readonly HandOffRun[];
  readonly cut: boolean;
}

export interface HandOffsPort {
  sentBack(place: HandOffsPlace, read: SentBackRead): Promise<HandOffRuns>;

  ofTasks(place: HandOffsPlace, read: TaskRunsRead): Promise<HandOffRuns>;
}
