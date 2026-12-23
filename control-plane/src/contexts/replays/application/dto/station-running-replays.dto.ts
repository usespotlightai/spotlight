import type { MoneyDto } from '@replays/application/dto/replays.dto';
import type { CalibrationWork } from '@replays/application/services/calibration-waits.service';
import type { CalibrationOutcome } from '@replays/domain/services/calibration-stop';
import type { LadderRung } from '@replays/domain/services/cost-ladder';
import type {
  PatternFailureKind,
  PatternProof,
  PatternReproduction,
} from '@replays/domain/value-objects/pattern-aim.vo';
import type { SearchState } from '@replays/domain/value-objects/search-state';
import type { SearchTrigger } from '@replays/domain/value-objects/search-trigger';
import { RUN_WAIT_REASON_FACTS } from '@runs/application/ports/run-facts.port';

export const CALIBRATION_WAIT_REASONS = RUN_WAIT_REASON_FACTS;

export interface RunningSearchDto {
  readonly searchId: string;
  readonly trigger: SearchTrigger;
  readonly state: SearchState;
  readonly calibrating: boolean;
  readonly startedAt: string;
  readonly requested: readonly string[];
  readonly askedFor: readonly string[];
  readonly spent: MoneyDto;
  readonly ceiling: MoneyDto;
  readonly plan: RunningSearchPlanDto;
  readonly pattern: RunningSearchPatternDto | null;
  // The cheaper models a cost search tries, cheapest first, and how each went (R11-P2-75).
  readonly ladder: readonly LadderRung[];
}

export interface RunningSearchPlanDto {
  readonly patternTasks: number;
  readonly otherTasks: number;
  readonly heldOutTasks: number;
  readonly repeats: number;
  readonly seedRepeats: number;
  readonly candidates: number;
  readonly runs: number;
  readonly expected: MoneyDto;
  // Judging those runs, beside expected within the ceiling (R10-21); null until the station's judge is priced.
  readonly judging: MoneyDto | null;
}

export interface RunningSearchPatternDto {
  readonly proof: PatternProof;
  readonly reproduction: PatternReproduction | null;
  readonly failureKind: PatternFailureKind | null;
}

export interface RunningReplayCheckPlanDto {
  readonly tasks: number;
  readonly patternTasks: number;
  readonly repeats: number;
  readonly baselineRepeats: number | null;
  readonly ceiling: MoneyDto;
}

export interface RunningReplayCheckDto {
  readonly checkId: string;
  readonly pullRequest: number | null;
  readonly commit: string | null;
  readonly startedAt: string;
  readonly plan: RunningReplayCheckPlanDto | null;
}

// Why the calibration's queued runs of that work cannot start, as Runs last saw it.
export interface CalibrationWaitingDto {
  readonly work: CalibrationWork;
  readonly reason: (typeof CALIBRATION_WAIT_REASONS)[number];
  readonly since: string;
  readonly quiet: {
    readonly hosts: readonly string[];
    readonly since: string | null;
  } | null;
  readonly image: string | null;
  readonly until: string | null;
  readonly harness: string | null;
}

export interface RunningCalibrationDto {
  readonly replayId: string;
  readonly startedAt: string;
  readonly spent: MoneyDto;
  readonly ceiling: MoneyDto;
  // Since when it waits at its ceiling for its budget; null while it replays.
  readonly pausedAt: string | null;
  // What keeps its queued runs from starting; null while its work goes on or waits its turn.
  readonly waiting: CalibrationWaitingDto | null;
}

export interface EndedCalibrationDto {
  readonly replayId: string;
  readonly endedAt: string;
  readonly spent: MoneyDto;
  readonly ceiling: MoneyDto;
  readonly outcome: CalibrationOutcome;
  // What its runs cost against the price its plan showed, when it stopped for that.
  readonly rates: {
    readonly measured: MoneyDto;
    readonly planned: MoneyDto;
  } | null;
}

export interface StationRunningReplaysDto {
  readonly search: RunningSearchDto | null;
  readonly calibration: RunningCalibrationDto | null;
  readonly lastCalibration: EndedCalibrationDto | null;
  readonly checks: readonly RunningReplayCheckDto[];
}
