import type { CeilingRaiseDto } from '@replays/application/dto/ceiling-raise.dto';
import type { JudgeStatusDto } from '@replays/application/dto/judge-status.dto';
import type { MoneyDto } from '@replays/application/dto/replays.dto';

export interface PausedRestDto {
  readonly replayId: string;
  readonly runs: number;
  readonly needed: MoneyDto | null;
}

export interface CalibrationPlanDto {
  readonly stationId: string;
  readonly tasks: number;
  readonly repeats: number;
  readonly runs: number;
  readonly expected: MoneyDto | null;
  readonly perRun: MoneyDto | null;
  readonly paidRuns: number | null;
  readonly judging: MoneyDto | null;
  readonly ceiling: MoneyDto;
  readonly needed: MoneyDto | null;
  readonly refusal: string | null;
  readonly raise: CeilingRaiseDto | null;
  // The paused calibration a start resumes, and what it has left; null when a start starts afresh.
  readonly resumes: PausedRestDto | null;
  // Who judges the readings, or why judging is held.
  readonly judge: JudgeStatusDto;
}
