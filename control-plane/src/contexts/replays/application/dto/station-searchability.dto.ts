import type { CeilingRaiseDto } from '@replays/application/dto/ceiling-raise.dto';
import type { JudgeStatusDto } from '@replays/application/dto/judge-status.dto';
import type { MoneyDto } from '@replays/application/dto/replays.dto';
import type { NotSearchableText } from '@replays/application/rendering/not-searchable.text';
import type { CalibrationPause } from '@replays/domain/services/calibration-resume';
import type { CalibrationStatus } from '@replays/domain/services/calibration-status';
import type { JudgeBudgetWaitKind } from '@replays/domain/value-objects/judge-budget-wait.vo';

export interface StationSearchabilityDto {
  readonly stationId: string;
  readonly searchable: boolean;
  readonly calibration: CalibrationStatus['kind'] | null;
  readonly reasons: readonly NotSearchableText[];
  // Set whenever a search is not refused and the live config does not plainly track live.
  readonly caveat: string | null;
  // Set while the station is judged on the handover question and has too few first runs people sent back to calibrate.
  readonly sentBackLack: SentBackLackText | null;
  // Set while searches skip the station because its written search ceiling is too low.
  readonly raise: CeilingRaiseDto | null;
  // Set while a judge proposal, or judging the newest reading twice, waits on the line's monthly search ceiling.
  readonly judgeWait: JudgeBudgetWaitText | null;
  // Set while a calibration of the station paused at its ceiling waits for its budget, or for a search of the station.
  readonly paused: CalibrationPausedText | null;
  // Who judges the readings, or why judging is held.
  readonly judge: JudgeStatusDto;
}

export interface JudgeBudgetWaitText {
  readonly kind: JudgeBudgetWaitKind;
  readonly needed: MoneyDto;
  readonly note: string;
}

export interface CalibrationPausedText {
  readonly replayId: string;
  readonly kind: CalibrationPause['kind'];
  // What the rest needs of the line's month, or what the written ceiling must be raised to; null while unpriced.
  readonly needed: MoneyDto | null;
  readonly note: string;
  readonly todo: string;
  // The raise that lets it resume: its written replay_check ceiling's, or the line's monthly_ceiling's.
  readonly raise: CeilingRaiseDto | null;
}

export interface SentBackLackText {
  readonly tasks: number;
  readonly needed: number;
  readonly note: string;
}
