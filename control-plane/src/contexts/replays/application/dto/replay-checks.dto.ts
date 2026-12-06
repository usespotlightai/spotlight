import type {
  GainEstimateDto,
  MoneyDto,
  RateIntervalDto,
} from '@replays/application/dto/replays.dto';
import type { TaskRow } from '@replays/application/dto/task-rows.dto';
import type { CheckPatternVerdict } from '@replays/domain/services/check-pattern-reading';
import type {
  CheckResult,
  FailedBecause,
  UndecidedBecause,
} from '@replays/domain/services/replay-check-result';
import type { ReplayStopCause } from '@replays/domain/value-objects/replay-stop-cause';

export interface SkippedHookDto {
  readonly hook: string;
  readonly because: string;
}

export interface RunUsageDto {
  readonly runs: number;
  readonly pricedRuns: number;
  readonly totalCost: MoneyDto | null;
  readonly meteredCost: MoneyDto | null;
  readonly tokens: number | null;
  readonly ms: number | null;
}

export interface RunUsageChangeDto {
  readonly totalCost: MoneyDto | null;
  readonly meteredCost: MoneyDto | null;
  readonly tokens: number | null;
  readonly ms: number | null;
}

export interface ReplayProgressDto {
  readonly runsPlanned: number;
  readonly runsEnded: number;
  readonly runsInFlight: number;
}

export interface CheckSideDto {
  readonly state: string | null;
  readonly entries: number;
  readonly scored: number;
  readonly succeeded: number | null;
  readonly successRate: number | null;
  readonly interval: RateIntervalDto | null;
  readonly tasksScored: number;
  readonly spent: MoneyDto | null;
  readonly stoppedBecause: ReplayStopCause | null;
  readonly usage: RunUsageDto | null;
  readonly progress: ReplayProgressDto | null;
  readonly skippedHooks: readonly SkippedHookDto[];
}

export interface ReplayCheckDto {
  readonly id: string;
  readonly teamId: string;
  readonly lineId: string;
  readonly stationId: string;
  readonly stationKey: string;
  readonly setId: string;
  readonly candidateId: string;
  readonly replayId: string | null;
  readonly reusedReplayIds: readonly string[];
  readonly baselineReplayId: string | null;
  readonly attempt: number;
  readonly reference: {
    readonly commit: string | null;
    readonly pullRequest: number | null;
  };
  readonly liveFingerprint: string;
  readonly candidateFingerprint: string;
  readonly scoringPinnedToLive: readonly string[];
  readonly threshold: {
    readonly maxRegressions: number;
    readonly minGain: number;
    readonly ceiling: MoneyDto;
    readonly unpricedRun: MoneyDto | null;
  };
  readonly repeats: number;
  readonly gain: GainEstimateDto | null;
  readonly result: CheckResult;
  readonly undecidedBecause: UndecidedBecause | null;
  readonly failedBecause: FailedBecause | null;
  readonly pattern: CheckPatternDto | null;
  readonly taskCount: number;
  readonly compared: number;
  readonly candidate: CheckSideDto;
  readonly baseline: CheckSideDto;
  readonly usageChange: RunUsageChangeDto | null;
  readonly tasks: readonly TaskRow[];
  readonly stoppedAt: string | null;
  readonly stopNote: string | null;
  readonly createdAt: string;
}

export interface CheckPatternDto {
  readonly shows: string;
  readonly tasks: number;
  readonly live: { readonly shown: number; readonly scored: number };
  readonly change: { readonly shown: number; readonly scored: number };
  readonly verdict: CheckPatternVerdict;
  readonly reason: string;
}
