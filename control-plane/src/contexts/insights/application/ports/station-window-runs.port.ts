import type { StationRunsPlace } from '@insights/application/ports/station-run-usage.port';

export const STATION_WINDOW_RUNS = Symbol('STATION_WINDOW_RUNS');

export interface StationWindowRun {
  readonly runId: string;
  readonly taskId: string;
  readonly beganAt: Date;
  readonly fingerprint: string | null;
  readonly agentFingerprint: string | null;
}

export interface WindowRunsRead {
  readonly after: Date;
  readonly until: Date;
  readonly count: number;
}

export interface StationWindowRunsPort {
  between(
    place: StationRunsPlace,
    read: WindowRunsRead,
  ): Promise<readonly StationWindowRun[]>;
}
