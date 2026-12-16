import type { CandidatePullRequestDto } from '@replays/application/dto/config-pull-requests.dto';
import type {
  RunUsageChangeDto,
  RunUsageDto,
} from '@replays/application/dto/replay-checks.dto';
import type {
  GainEstimateDto,
  RateIntervalDto,
  SetHealthDto,
  StationChangeDto,
} from '@replays/application/dto/replays.dto';
import type { ChartStatus } from '@replays/application/queries/views/replayed-chart';
import type { ObservabilityCheck } from '@replays/domain/services/observability-guard';
import type { ShownOverLive } from '@replays/domain/services/shown-over-live';
import type { KeptFinding } from '@replays/domain/value-objects/hiding-finding';
import type { ReplayStopCause } from '@replays/domain/value-objects/replay-stop-cause';
import type { ReplayedPeriodName } from '@replays/domain/value-objects/replayed-period.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';

export interface ReplayedPeriodDto {
  readonly name: ReplayedPeriodName;
  readonly from: string;
  readonly to: string;
}

export interface ReplaySetHealthDto extends SetHealthDto {
  readonly tasks: number;
  readonly runs: number;
  readonly oldestRunEndedAt: string | null;
  readonly newestRunEndedAt: string | null;
  readonly lastAddedAt: string | null;
  readonly minGain: number;
}

export interface ReplayedBaselineDto {
  readonly replayId: string;
  readonly state: string;
  readonly fingerprint: string | null;
  readonly scored: number;
  readonly successRate: number | null;
  readonly interval: RateIntervalDto | null;
  readonly costPerRun: number | null;
  readonly currency: string;
  readonly endedAt: string | null;
  readonly chartStatus: ChartStatus;
}

export interface ReplayedHeldOutDto {
  readonly replayId: string;
  readonly state: string | null;
  readonly score: number | null;
  readonly interval: RateIntervalDto | null;
  readonly tasks: number;
  readonly runs: number;
}

export interface ReplayedLiveDto {
  readonly successRate: number | null;
  readonly interval: RateIntervalDto | null;
  readonly costPerRun: number | null;
  readonly currency: string;
  readonly usage: RunUsageDto | null;
}

export interface ReplayedSeedDto {
  readonly successRate: number | null;
  readonly interval: RateIntervalDto | null;
  readonly costPerRun: number | null;
  readonly scored: number;
  readonly chartStatus: ChartStatus;
}

// How a finished search judged its candidates; inconclusive when none was compared on as many tasks as the gate needs.
export interface ReplayedSearchVerdictDto {
  readonly outcome: 'picked' | 'declined' | 'inconclusive';
  readonly declined: string | null;
  readonly compared: number | null;
  readonly needed: number | null;
}

// Gate (a) of a pattern search: an exact one-sided sign test on the held-out pattern tasks.
export interface ReplayedPatternGateDto {
  readonly wins: number;
  readonly losses: number;
  readonly ties: number;
  readonly pValue: number;
  readonly candidates: number;
  readonly alpha: number;
  readonly passes: boolean;
  readonly searchedDrop: number | null;
  readonly heldOutDrop: number | null;
  readonly fitted: boolean;
}

// Gate (b): the one-sided 95% upper bound on the loss in success on the control tasks.
export interface ReplayedControlBoundDto {
  readonly tasks: number;
  readonly needed: number;
  readonly margin: number;
  readonly discordance: number;
  readonly loss: number | null;
  readonly bound: number | null;
  readonly verdict: 'held' | 'broken' | 'underpowered';
}

export interface ReplayedProofDto {
  readonly pattern: ReplayedPatternGateDto | null;
  readonly control: ReplayedControlBoundDto;
}

export interface ReplayedSearchDto {
  readonly searchId: string;
  readonly state: string;
  readonly objective: SearchObjective;
  readonly startedAt: string;
  readonly stopReason: string | null;
  readonly verdict: ReplayedSearchVerdictDto | null;
  // What the strict gate measured for this candidate; null until the search picked.
  readonly proof: ReplayedProofDto | null;
  readonly seed: ReplayedSeedDto;
}

export interface CandidateChecksDto {
  readonly hiding: readonly KeptFinding[];
  readonly observability: ObservabilityCheck | null;
  readonly needsAPerson: boolean;
}

export interface ReplayedCandidateDto {
  readonly candidateId: string;
  readonly name: string;
  readonly hypothesis: string | null;
  readonly fingerprint: string | null;
  readonly changes: readonly StationChangeDto[];
  readonly replayId: string;
  readonly replayState: string | null;
  readonly replayStoppedBecause: ReplayStopCause | null;
  readonly replayedAt: string | null;
  readonly tasks: number;
  readonly runs: number;
  readonly successRate: number | null;
  readonly interval: RateIntervalDto | null;
  readonly scored: number;
  readonly heldOut: ReplayedHeldOutDto | null;
  readonly costPerRun: number | null;
  readonly currency: string;
  readonly live: ReplayedLiveDto | null;
  readonly successRateOnCompared: number | null;
  readonly intervalOnCompared: RateIntervalDto | null;
  readonly costPerRunOnCompared: number | null;
  readonly usageOnCompared: RunUsageDto | null;
  readonly usageChangeOverLive: RunUsageChangeDto | null;
  readonly regressions: number | null;
  readonly compared: number;
  readonly gainOverLive: GainEstimateDto | null;
  readonly onFrontier: boolean | null;
  readonly search: ReplayedSearchDto | null;
  readonly pullRequest: CandidatePullRequestDto | null;
  readonly checks: CandidateChecksDto;
  readonly chartStatus: ChartStatus;
  readonly shown: ReplayedShownDto;
}

export type ReplayedShownDto = ShownOverLive<RateIntervalDto>;

export interface ReplayedSetDto {
  readonly setId: string;
  readonly stationGone: boolean;
  readonly health: ReplaySetHealthDto;
  readonly baseline: ReplayedBaselineDto | null;
  readonly chartCurrency: string | null;
  readonly candidates: readonly ReplayedCandidateDto[];
}

export interface ReplayedStationDto {
  readonly lineId: string;
  readonly stationId: string;
  readonly sets: readonly ReplayedSetDto[];
}

export interface ReplayedCandidatesDto {
  readonly period: ReplayedPeriodDto;
  readonly truncated: boolean;
  readonly stations: readonly ReplayedStationDto[];
}
