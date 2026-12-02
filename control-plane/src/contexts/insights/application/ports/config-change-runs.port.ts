import type { ConfigChange } from '@insights/domain/aggregates/config-change-outcome.aggregate';
import type { RunFact } from '@insights/domain/value-objects/run-fact.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const CONFIG_CHANGE_RUNS = Symbol('INSIGHTS_CONFIG_CHANGE_RUNS');

export interface ChangeAtStation {
  readonly teamId: TeamId;
  readonly stationId: StationId;
  readonly change: ConfigChange;
}

export interface ConfigChangeRuns {
  readonly before: readonly RunFact[];
  readonly restored: readonly RunFact[];
  readonly after: readonly RunFact[];
  readonly superseded: boolean;
}

export interface RunStart {
  readonly teamId: TeamId;
  readonly stationId: StationId;
  readonly beganAt: Date;
  readonly runId: RunId;
}

export interface ConfigChangeRunsPort {
  firstAfter(start: RunStart): Promise<RunFact | null>;

  around(change: ChangeAtStation, max: number): Promise<ConfigChangeRuns>;
}
