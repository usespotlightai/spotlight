import type { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import type { ConfigChangeShape } from '@work/application/contracts/station-config.contract';
import type { PlannedMemorySet } from '@work/application/ports/station-memories.port';

export const STATION_CONFIG_CANDIDATES = Symbol('STATION_CONFIG_CANDIDATES');

interface StationConfigJudge {
  readonly claims: readonly string[];
  readonly passThreshold: number;
  readonly mustHold: readonly string[];
}

interface StationDependsOn {
  readonly harnessProfile: string | null;
  readonly skills: readonly string[];
  readonly tools: readonly string[];
}

export interface StationConfigFacts {
  readonly fingerprint: string;
  readonly handoverWords: readonly string[];
  readonly ends: boolean;
  readonly check: string | null;
  readonly diffs: boolean;
  readonly judge: StationConfigJudge | null;
  readonly rubricHash: string | null;
  readonly trialTools: readonly string[];
  readonly dependsOn: StationDependsOn;
}

export type ValidatedStationConfig =
  | {
      readonly ok: true;
      readonly candidate: StationConfigFacts;
      readonly live: StationConfigFacts;
      readonly changes: readonly ConfigChangeShape[];
    }
  | { readonly ok: false; readonly problems: readonly ConfigurationProblem[] };

export interface LiveStationConfig {
  readonly lineKey: string;
  readonly config: StationConfigFacts;
  // The config without its judge: what decides how its runs behave and cost.
  readonly agentFingerprint: string;
}

export interface StationConfigCandidatesPort {
  validate(
    lineId: string,
    stationId: string,
    station: unknown,
    repositories?: unknown,
    memories?: readonly PlannedMemorySet[],
  ): Promise<ValidatedStationConfig | null>;

  live(lineId: string, stationId: string): Promise<LiveStationConfig | null>;
}
