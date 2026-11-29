import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { FingerprintedConfig } from '@work/application/contracts/station-config.contract';

export const STATION_RUNS = Symbol('STATION_RUNS');

export interface EndedStationRun {
  readonly runId: string;
  readonly workspaceId: string;
  readonly teamId: string;
  readonly lineId: string;
  readonly stationId: string;
  readonly taskId: string;
  readonly fingerprint: string | null;
  readonly agentFingerprint: string | null;
  readonly runNumber: number;
  readonly harness: string;
  readonly model: string | null;
  readonly effort: string | null;
  readonly profileKey: string | null;
  readonly repositories: readonly Repository[];
  readonly skills: readonly string[];
  readonly queuedAt: Date;
  readonly startedAt: Date | null;
  readonly endedAt: Date;
  readonly queuedMs: number;
  readonly runningMs: number;
}

export interface RunHarnessChoice {
  readonly harness: string;
  readonly model: string | null;
  readonly effort: string | null;
}

export interface StationTaskRun {
  readonly runId: string;
  readonly workspaceId: string;
  readonly taskId: string;
  readonly teamId: string;
}

export interface UnfinishedStationRun {
  readonly runId: string;
  readonly lineId: string;
  readonly stationId: string;
  readonly taskId: string;
  readonly openedBy: string | null;
  readonly harness: string;
  readonly model: string | null;
  readonly progress: 'queued' | 'in-progress' | 'stopping';
  readonly queuedAt: Date;
  readonly startedAt: Date | null;
}

interface TracedStation {
  readonly stationId: string;
  readonly name: string;
  readonly color: string;
  readonly position: number;
  readonly count: number;
}

interface TracedTask {
  readonly taskId: string;
  readonly title: string;
  readonly input: string | null;
  readonly stationId: string;
}

export interface TracedRunsWanted {
  readonly taskIds: readonly string[];
  readonly runIds: readonly string[];
  readonly stationIds: readonly string[];
}

export interface TracedWork {
  readonly tasks: readonly TracedTask[];
  readonly stations: readonly TracedStation[];
  readonly outputs: ReadonlyMap<string, string>;
}

/** The task a run worked on and the station it ran at, by their names; null where the run had none, or it is gone. */
export interface WorkedRun {
  readonly runId: string;
  readonly task: string | null;
  readonly station: string | null;
}

export interface StationRunsPort {
  ended(runId: string): Promise<EndedStationRun | null>;

  taskRunOf(runId: string): Promise<StationTaskRun | null>;

  /** The harness, model and effort a task or trial run was configured with; null when no station configured it. */
  harnessChoiceOf(runId: string): Promise<RunHarnessChoice | null>;

  unfinished(teamId: string): Promise<readonly UnfinishedStationRun[]>;

  configsInOrder(
    fingerprints: readonly string[],
  ): Promise<readonly FingerprintedConfig[]>;

  traced(wanted: TracedRunsWanted): Promise<TracedWork>;

  /** The task and station each run worked on, for the runs work dispatched. */
  workedOn(runIds: readonly string[]): Promise<readonly WorkedRun[]>;
}
