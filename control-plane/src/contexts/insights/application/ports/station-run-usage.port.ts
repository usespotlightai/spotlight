export const STATION_RUN_USAGE = Symbol('STATION_RUN_USAGE');

interface StationRunCost {
  readonly amount: number;
  readonly currency: string;
}

interface StationRunTokens {
  readonly input: number | null;
  readonly output: number | null;
  readonly cacheRead: number | null;
  readonly cacheWrite: number | null;
}

interface StationRunContext {
  // Null only for a run that overflowed before the harness reported any reading.
  readonly tokens: number | null;
  readonly window: number | null;
  readonly overflowed: boolean;
}

interface StationRunMemories {
  readonly briefed: readonly string[];
  readonly duringRun: readonly string[];
}

export interface StationRunUsage {
  readonly runId: string;
  readonly taskId: string;
  readonly beganAt: Date;
  // Accepted or handed on; null with no verdict yet.
  readonly succeeded: boolean | null;
  readonly cost: StationRunCost | null;
  readonly tokens: StationRunTokens;
  readonly context: StationRunContext | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly agentFingerprint: string | null;
  readonly skills: readonly string[];
  readonly skillsRead: readonly string[] | null;
  readonly memories: StationRunMemories;
}

export interface StationRunsPlace {
  readonly workspaceId: string;
  readonly teamId: string;
  readonly stationId: string;
}

export type StationRunsKept =
  | 'any'
  | 'priced'
  | 'reads-known'
  | 'context-known';

// Whether a run nobody labelled is read: left out, or kept when it overflowed its context window.
export type StationRunsUndecided = 'left-out' | 'kept-when-overflowed';

export interface LatestRunsRead {
  readonly count: number;
  readonly kept: StationRunsKept;
  readonly undecided: StationRunsUndecided;
}

export interface RunsBeforeRead {
  readonly count: number;
  readonly kept: StationRunsKept;
  readonly from: Date;
  readonly before: Date;
  readonly setups: readonly string[];
}

export interface RunsAfterRead {
  readonly count: number;
  readonly kept: StationRunsKept;
  readonly undecided: StationRunsUndecided;
  // The runs began after this; null for any time.
  readonly after: Date | null;
  // The runs ran on another agent config than this one.
  readonly otherThan: string | null;
  // The runs ran on this station config fingerprint, such as a config change's own.
  readonly on: string | null;
}

export interface StationRunUsagePort {
  readonly baselineRuns: number;

  latest(
    place: StationRunsPlace,
    read: LatestRunsRead,
  ): Promise<readonly StationRunUsage[]>;

  lastBefore(
    place: StationRunsPlace,
    read: RunsBeforeRead,
  ): Promise<readonly StationRunUsage[]>;

  firstAfter(
    place: StationRunsPlace,
    read: RunsAfterRead,
  ): Promise<readonly StationRunUsage[]>;
}
