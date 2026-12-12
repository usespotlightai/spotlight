export const LINE_HAND_OFFS = Symbol('LINE_HAND_OFFS');

interface LineRunPass {
  readonly to: string;
  readonly at: Date;
}

export interface LineHandOffRun {
  readonly runId: string;
  readonly taskId: string;
  readonly stationId: string;
  readonly beganAt: Date;
  readonly passed: LineRunPass | null;
  readonly sentBackAt: Date | null;
  // Whether its work came back to its station, by the station-success rule: false once the send-back had a cause outside the run, or while no verdict is kept.
  readonly cameBack: boolean;
}

export interface LineRunsPlace {
  readonly workspaceId: string;
  readonly teamId: string;
  readonly lineId: string;
}

export interface SentBackRunsRead {
  readonly stationId: string;
  readonly from: Date;
  readonly until: Date;
  readonly cap: number;
}

export interface TaskRunsRead {
  readonly taskIds: readonly string[];
  readonly cap: number;
}

export interface LineHandOffRuns {
  readonly runs: readonly LineHandOffRun[];
  readonly cut: boolean;
}

export interface LineHandOffsPort {
  sentBack(
    place: LineRunsPlace,
    read: SentBackRunsRead,
  ): Promise<LineHandOffRuns>;

  ofTasks(place: LineRunsPlace, read: TaskRunsRead): Promise<LineHandOffRuns>;
}
