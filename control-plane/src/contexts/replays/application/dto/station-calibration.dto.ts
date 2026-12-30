import type { JudgeStatusDto } from '@replays/application/dto/judge-status.dto';
import type {
  MoneyDto,
  OracleReadingDto,
} from '@replays/application/dto/replays.dto';
import type { CalibrationStatus } from '@replays/domain/services/calibration-status';
import type {
  CalibrationBorderline,
  CalibrationShortfall,
  CalibrationSide,
  ClaimMiss,
} from '@replays/domain/services/replay-calibration';
import type { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import type { SentBackMeasure } from '@replays/domain/value-objects/sent-back-measure';

export interface CalibrationPassRuleDto {
  readonly claims: number;
  readonly matchedRuns: number;
  readonly claimsMet: readonly number[];
  readonly passThreshold: number | null;
  readonly succeededAtThreshold: number | null;
  readonly successAtThreshold: number | null;
}

export interface CalibrationReadingDto {
  readonly replayId: string;
  readonly fingerprint: string;
  readonly rubricVersion: string | null;
  readonly measuredAt: string;
  readonly runs: number;
  readonly succeeded: number;
  readonly success: number | null;
  readonly uncorrectedTasks: number;
  readonly sentBackRuns: number;
  readonly sentBackSucceeded: number;
  readonly sentBackSuccess: number | null;
  readonly sentBackTasks: number;
  readonly sentBackMeasure: SentBackMeasure;
  readonly missedClaims: readonly ClaimMiss[];
  readonly referenceMisses: number;
  readonly unreachedRuns: number;
  readonly conflictOnlyRuns: number;
  readonly unattributedRuns: number;
  readonly pairedTasks: number;
  readonly discordantTasks: number;
  readonly discordance: number | null;
  readonly distinctPairedTasks: number;
  readonly passRule: CalibrationPassRuleDto | null;
}

// The replay Spotlight starts after a calibration, of the live config handed each run's answer.
export interface StationOracleDto extends OracleReadingDto {
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly spent: MoneyDto;
  readonly ceiling: MoneyDto;
}

export interface StationCalibrationDto {
  readonly stationId: string;
  readonly setId: string;
  readonly status: CalibrationStatus['kind'];
  readonly shortfalls: readonly CalibrationShortfall[];
  readonly borderlines: readonly CalibrationBorderline[];
  readonly caveat: string | null;
  readonly sidesRead: readonly CalibrationSide[];
  readonly reading: CalibrationReadingDto | null;
  readonly measuringReplayId: string | null;
  readonly oracle: StationOracleDto | null;
  readonly refuses: boolean;
  readonly minSuccess: number;
  readonly maxSentBackSuccess: number;
  readonly maxDiscordance: number;
  readonly minTasks: number;
  // Who judges the readings, or why judging is held.
  readonly judge: JudgeStatusDto;
  readonly minSideTasks: number;
}

export type StationCalibrationStarted =
  | {
      readonly outcome: 'started' | 'measuring' | 'resumed';
      readonly id: string;
    }
  | {
      readonly outcome: 'no-replay-check' | 'no-runs-to-replay' | 'searching';
    }
  | {
      readonly outcome:
        | 'too-few-tasks'
        | 'too-few-sent-back'
        | 'ceiling-too-low'
        | 'over-month'
        | 'awaiting-live-runs'
        | 'paused';
      readonly detail: string;
      // The raise a config pull request would propose, for a written replay_check ceiling Spotlight may raise.
      readonly raise: CeilingRaise | null;
    }
  | { readonly outcome: 'forbidden'; readonly act: string };
