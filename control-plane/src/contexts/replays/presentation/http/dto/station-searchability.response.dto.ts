import { ApiProperty } from '@nestjs/swagger';
import { MoneyResponseDto } from '@platform/http/dto/money.response.dto';
import type {
  CalibrationPausedText,
  JudgeBudgetWaitText,
  SentBackLackText,
  StationSearchabilityDto,
} from '@replays/application/dto/station-searchability.dto';
import type { NotSearchableText } from '@replays/application/rendering/not-searchable.text';
import {
  CALIBRATION_PAUSES,
  type CalibrationPause,
} from '@replays/domain/services/calibration-resume';
import {
  CALIBRATION_STATUSES,
  type CalibrationStatus,
} from '@replays/domain/services/calibration-status';
import {
  NOT_SEARCHABLE_KINDS,
  type NotSearchable,
  SEVERITIES,
  type Severity,
} from '@replays/domain/services/station-searchability';
import {
  JUDGE_BUDGET_WAITS,
  type JudgeBudgetWaitKind,
} from '@replays/domain/value-objects/judge-budget-wait.vo';
import { CeilingRaiseResponseDto } from '@replays/presentation/http/dto/ceiling-raise.response.dto';
import { JudgeDraftResponseDto } from '@replays/presentation/http/dto/judge-draft.response.dto';
import { JudgeStatusResponseDto } from '@replays/presentation/http/dto/judge-status.response.dto';

export class NotSearchableResponseDto {
  @ApiProperty({ enum: NOT_SEARCHABLE_KINDS })
  readonly kind: NotSearchable['kind'];

  @ApiProperty({
    description: 'What keeps the search back, as a sentence to show as a title',
    example: 'The line has no replay_check block.',
  })
  readonly reason: string;

  @ApiProperty({
    description:
      'What to do about it, with any figures, to show under the reason',
    example:
      'Add a replay_check block to the line to set the budget for calibration.',
  })
  readonly todo: string;

  @ApiProperty({
    description:
      'Whether it keeps a search from running or being trusted. A station with no judge can still be searched, on the accepted change alone',
  })
  readonly blocking: boolean;

  @ApiProperty({
    enum: SEVERITIES,
    description:
      'How to show it. A warning needs a fix. Info clears as people accept work, or says what a person chose, such as searches off',
  })
  readonly severity: Severity;

  @ApiProperty({
    type: MoneyResponseDto,
    nullable: true,
    description:
      'Set when the last calibration stopped short and a calibration started now can pay for what it needs: the ceiling it replays under',
  })
  readonly retryCeiling: MoneyResponseDto | null;

  @ApiProperty({
    type: JudgeDraftResponseDto,
    nullable: true,
    description:
      'Set on replay-off-live when Spotlight drafted what a person can take instead of a judge search: the runs it rests on, and claims to propose as a config pull request',
  })
  readonly draft: JudgeDraftResponseDto | null;

  @ApiProperty({
    description:
      'On judge-unstable, how many second verdicts of the judge are still to come: until they are in, its claims need no change. Zero on every other reason',
    example: 0,
  })
  readonly pendingJudgings: number;

  constructor(reason: NotSearchableText) {
    this.kind = reason.kind;
    this.reason = reason.reason;
    this.todo = reason.todo;
    this.blocking = reason.blocking;
    this.severity = reason.severity;
    this.retryCeiling =
      reason.retryCeiling && new MoneyResponseDto(reason.retryCeiling);
    this.draft = reason.draft && new JudgeDraftResponseDto(reason.draft);
    this.pendingJudgings = reason.pendingJudgings;
  }
}

export class SentBackLackResponseDto {
  @ApiProperty({
    description: 'First runs people sent back that the replay set has',
  })
  readonly tasks: number;

  @ApiProperty({
    description: 'First runs people sent back that a calibration needs',
  })
  readonly needed: number;

  @ApiProperty({
    description: 'The lack as one sentence to show',
    example: 'Calibration needs 5 runs people sent back; this station has 0.',
  })
  readonly note: string;

  constructor(lack: SentBackLackText) {
    this.tasks = lack.tasks;
    this.needed = lack.needed;
    this.note = lack.note;
  }
}

export class JudgeBudgetWaitResponseDto {
  @ApiProperty({
    enum: JUDGE_BUDGET_WAITS,
    description:
      'What waits: proving a judge proposal, or judging the newest reading twice',
  })
  readonly kind: JudgeBudgetWaitKind;

  @ApiProperty({
    type: MoneyResponseDto,
    description:
      'The monthly_ceiling of the line that lets it go ahead, on top of what the month committed when Spotlight last looked',
  })
  readonly needed: MoneyResponseDto;

  @ApiProperty({
    description: 'The wait as one sentence to show',
    example:
      "A judge proposal waits on the line's monthly search ceiling; raise monthly_ceiling to at least 182.70 USD to prove it.",
  })
  readonly note: string;

  constructor(wait: JudgeBudgetWaitText) {
    this.kind = wait.kind;
    this.needed = new MoneyResponseDto(wait.needed);
    this.note = wait.note;
  }
}

export class CalibrationPausedResponseDto {
  @ApiProperty({ description: 'The paused calibration' })
  readonly replayId: string;

  @ApiProperty({
    enum: CALIBRATION_PAUSES,
    description:
      'What it waits for: room in the line’s search month for a ceiling Spotlight sizes, a raised written replay_check ceiling, or a priced run of the live config',
  })
  readonly kind: CalibrationPause['kind'];

  @ApiProperty({
    type: MoneyResponseDto,
    nullable: true,
    description:
      'What the rest needs of the month, or what the written ceiling must be raised to; none while unpriced',
  })
  readonly needed: MoneyResponseDto | null;

  @ApiProperty({
    description: 'The pause as one sentence to show',
    example:
      'Paused: raise the line’s monthly_ceiling to $56.00, or wait until the month renews on 2027-01-01.',
  })
  readonly note: string;

  @ApiProperty({
    description:
      'When it resumes, after a sentence on the searches that wait for it, if any do',
    example: 'It resumes once the line’s search month has room.',
  })
  readonly todo: string;

  @ApiProperty({
    type: CeilingRaiseResponseDto,
    nullable: true,
    description:
      'Set while it waits on the written replay_check ceiling or the line’s month: propose raising it with POST …/stations/{stationId}/ceiling-raises',
  })
  readonly raise: CeilingRaiseResponseDto | null;

  constructor(paused: CalibrationPausedText) {
    this.replayId = paused.replayId;
    this.kind = paused.kind;
    this.needed = paused.needed && new MoneyResponseDto(paused.needed);
    this.note = paused.note;
    this.todo = paused.todo;
    this.raise = paused.raise && new CeilingRaiseResponseDto(paused.raise);
  }
}

export class StationSearchabilityResponseDto {
  @ApiProperty()
  readonly stationId: string;

  @ApiProperty({
    description:
      'Whether the station has runs to replay and no blocking reason holds. A search can still skip for a reason it reports when it runs, such as a ceiling too low for the set',
  })
  readonly searchable: boolean;

  @ApiProperty({
    enum: CALIBRATION_STATUSES,
    nullable: true,
    type: String,
    description:
      'The calibration of the live config, as read by readStationCalibration. Null while the station has no replay set',
  })
  readonly calibration: CalibrationStatus['kind'] | null;

  @ApiProperty({
    type: [NotSearchableResponseDto],
    description:
      'Each reason a search can’t start or be trusted, or tells configs less apart, with what to do about it. While no recent run reached the station, no reason says so: searchable is false',
  })
  readonly reasons: readonly NotSearchableResponseDto[];

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Set whenever a search of the station is not refused and its live config has no reading that plainly tracks live: a figure within sampling error of its bar (also while more of the set’s tasks are replayed to read it again), a reading under the previous judge, or none. Null when it tracks live or searches are refused',
    example:
      'Calibrated with a caveat: the accepted side sits within sampling error of its bar (12 of 18 replays of first runs people accepted succeeded; Spotlight needs at least 70%). Spotlight searches the station anyway; its replay scores may track live runs less closely than the standard asks.',
  })
  readonly caveat: string | null;

  @ApiProperty({
    type: SentBackLackResponseDto,
    nullable: true,
    description:
      'Set while the station is judged on whether a replay hands the task to the same place, and its replay set has too few first runs people sent back to calibrate',
  })
  readonly sentBackLack: SentBackLackResponseDto | null;

  @ApiProperty({
    type: CeilingRaiseResponseDto,
    nullable: true,
    description:
      'Set while searches skip the station because its written search ceiling is too low: propose raising it with POST …/stations/{stationId}/ceiling-raises',
  })
  readonly raise: CeilingRaiseResponseDto | null;

  @ApiProperty({
    type: JudgeBudgetWaitResponseDto,
    nullable: true,
    description:
      'Set while a judge proposal, or judging the newest reading twice, waits on the line’s monthly search ceiling. Spotlight looks again once the line changes, and hourly',
  })
  readonly judgeWait: JudgeBudgetWaitResponseDto | null;

  @ApiProperty({
    type: CalibrationPausedResponseDto,
    nullable: true,
    description:
      'Set while a calibration of the station paused at its ceiling waits for its budget. It keeps the runs it read and resumes by itself once its budget allows',
  })
  readonly paused: CalibrationPausedResponseDto | null;

  @ApiProperty({ type: JudgeStatusResponseDto })
  readonly judge: JudgeStatusResponseDto;

  constructor(searchability: StationSearchabilityDto) {
    this.stationId = searchability.stationId;
    this.searchable = searchability.searchable;
    this.calibration = searchability.calibration;
    this.reasons = searchability.reasons.map(
      (each) => new NotSearchableResponseDto(each),
    );
    this.caveat = searchability.caveat;
    this.sentBackLack =
      searchability.sentBackLack &&
      new SentBackLackResponseDto(searchability.sentBackLack);
    this.raise =
      searchability.raise && new CeilingRaiseResponseDto(searchability.raise);
    this.judgeWait =
      searchability.judgeWait &&
      new JudgeBudgetWaitResponseDto(searchability.judgeWait);
    this.paused =
      searchability.paused &&
      new CalibrationPausedResponseDto(searchability.paused);
    this.judge = new JudgeStatusResponseDto(searchability.judge);
  }
}
