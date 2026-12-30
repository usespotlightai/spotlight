import { ApiProperty } from '@nestjs/swagger';
import { MoneyResponseDto } from '@platform/http/dto/money.response.dto';
import type {
  CalibrationPassRuleDto,
  CalibrationReadingDto,
  StationCalibrationDto,
  StationOracleDto,
} from '@replays/application/dto/station-calibration.dto';
import {
  CALIBRATION_STATUSES,
  type CalibrationStatus,
} from '@replays/domain/services/calibration-status';
import {
  CALIBRATION_SHORTFALLS,
  CALIBRATION_SIDES,
  type CalibrationBorderline,
  type CalibrationShortfall,
  type CalibrationSide,
  type ClaimMiss,
} from '@replays/domain/services/replay-calibration';
import {
  SENT_BACK_MEASURES,
  type SentBackMeasure,
} from '@replays/domain/value-objects/sent-back-measure';
import { JudgeStatusResponseDto } from '@replays/presentation/http/dto/judge-status.response.dto';
import { OracleReadingResponseDto } from '@replays/presentation/http/dto/replays.response.dto';

export class CalibrationClaimMissResponseDto {
  @ApiProperty({ description: 'A claim of the judge, as worded' })
  readonly claim: string;

  @ApiProperty({
    description:
      'Replays of first runs people accepted as they were that failed it',
  })
  readonly failed: number;

  @ApiProperty({
    description:
      'Whether the claim must hold: a run that fails it fails whatever the pass threshold',
  })
  readonly mustHold: boolean;

  constructor(miss: ClaimMiss) {
    this.claim = miss.claim;
    this.failed = miss.failed;
    this.mustHold = miss.mustHold;
  }
}

export class CalibrationBorderlineResponseDto {
  @ApiProperty({ enum: CALIBRATION_SHORTFALLS })
  readonly figure: CalibrationShortfall;

  @ApiProperty({
    description:
      'Replays that succeeded, or, for discordance, tasks whose two replays disagreed',
  })
  readonly count: number;

  @ApiProperty({
    description: 'Replays, or, for discordance, tasks replayed twice',
  })
  readonly of: number;

  constructor(borderline: CalibrationBorderline) {
    this.figure = borderline.figure;
    this.count = borderline.count;
    this.of = borderline.of;
  }
}

export class CalibrationPassRuleResponseDto {
  @ApiProperty({ description: 'Claims the judge checks on each run' })
  readonly claims: number;

  @ApiProperty({
    description:
      'Scored runs whose change the judge found to do what the accepted change did',
  })
  readonly matchedRuns: number;

  @ApiProperty({
    type: [Number],
    description:
      'For each claim, in order, how many of the matched runs met it. A claim most of them miss is one people accepted work without',
  })
  readonly claimsMet: readonly number[];

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.8,
    description:
      'The share of claims that 85% of the matched runs meet: the pass threshold replays of these accepted tasks point to. Null with fewer than 20 matched runs, or when no share is met by that many. The judge keeps the station’s own threshold until the team sets this one',
  })
  readonly passThreshold: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    description:
      'Of all scored runs, those that would succeed at it. The threshold comes from these same runs, so at least 85% of the matched ones pass by construction: the next seed scored under it is what tests it',
  })
  readonly succeededAtThreshold: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.86,
    description: 'succeededAtThreshold out of runs',
  })
  readonly successAtThreshold: number | null;

  constructor(rule: CalibrationPassRuleDto) {
    this.claims = rule.claims;
    this.matchedRuns = rule.matchedRuns;
    this.claimsMet = rule.claimsMet;
    this.passThreshold = rule.passThreshold;
    this.succeededAtThreshold = rule.succeededAtThreshold;
    this.successAtThreshold = rule.successAtThreshold;
  }
}

export class CalibrationReadingResponseDto {
  @ApiProperty({
    description:
      'The replay of the live config it was measured from: the whole replay set, each run at least twice',
  })
  readonly replayId: string;

  @ApiProperty({ description: 'The station config the replay ran' })
  readonly fingerprint: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The version of the judge’s rubric that scored it',
  })
  readonly rubricVersion: string | null;

  @ApiProperty({ format: 'date-time' })
  readonly measuredAt: string;

  @ApiProperty({
    description:
      'Replay runs scored of tasks people accepted as the station’s first run left the work; a run accepted only after a person corrected it, or after another round at the station, is left out',
  })
  readonly runs: number;

  @ApiProperty({ description: 'Of those, the ones that succeeded' })
  readonly succeeded: number;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.31,
    description:
      'succeeded out of runs. Every one of those tasks was accepted live as it was, so the live rate on them is 1',
  })
  readonly success: number | null;

  @ApiProperty({
    description:
      'Tasks scored whose replayed run, the station’s first of the task, people accepted without a correction. Success is read once there are minSideTasks of them',
  })
  readonly uncorrectedTasks: number;

  @ApiProperty({
    description:
      'Runs scored on the sent-back side, tasks whose first run at the station people sent back or corrected: these should not succeed. See sentBackMeasure for what was scored',
  })
  readonly sentBackRuns: number;

  @ApiProperty({ description: 'Of those, the ones that succeeded' })
  readonly sentBackSucceeded: number;

  @ApiProperty({
    enum: SENT_BACK_MEASURES,
    enumName: 'SentBackMeasure',
    description:
      'What the sent-back side scored. own-work: the judge’s verdict on the work people sent back, as they received it. replays: replays of those first runs, on readings kept before Spotlight judged the work itself; a replay starts from the run’s base and cannot meet a conflict the base made later',
  })
  readonly sentBackMeasure: SentBackMeasure;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.2,
    description:
      'sentBackSucceeded out of sentBackRuns. People did not accept any of that work as it was, so the live rate on them is 0',
  })
  readonly sentBackSuccess: number | null;

  @ApiProperty({
    description:
      'Tasks scored whose replayed first run people sent back or corrected. That side is read once there are minSideTasks of them',
  })
  readonly sentBackTasks: number;

  @ApiProperty({
    type: [CalibrationClaimMissResponseDto],
    description:
      'The claims the judge failed most on replays of first runs people accepted as they were, most first: up to 3 must-hold claims, then up to 3 others. A claim near the top may be stricter than the team',
  })
  readonly missedClaims: readonly CalibrationClaimMissResponseDto[];

  @ApiProperty({
    description:
      'Replays of first runs people accepted as they were that failed the judge’s comparison with the accepted run, whatever their claims',
  })
  readonly referenceMisses: number;

  @ApiProperty({
    description:
      'Replays of the set’s first runs that failed before their agent took a turn, such as when the model provider rejected the runner’s credential. The reading leaves them out',
  })
  readonly unreachedRuns: number;

  @ApiProperty({
    description:
      'First runs people sent back only because their branch conflicts with its base. A replay starts from a fixed base and the judge reads the run’s own change, so neither meets the conflict. The reading leaves them out',
  })
  readonly conflictOnlyRuns: number;

  @ApiProperty({
    description:
      'First runs whose work came back with nothing faulting their own change, such as when the line moved it back for checks that failed. The judge has no fault to find, so the reading leaves them out',
  })
  readonly unattributedRuns: number;

  @ApiProperty({
    description:
      'A/A pairs: tasks scored in two repeats of the same config, once in each calibration read together',
  })
  readonly pairedTasks: number;

  @ApiProperty({
    description: 'Of those, the ones whose two repeats got different verdicts',
  })
  readonly discordantTasks: number;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.2,
    description: 'discordantTasks out of pairedTasks',
  })
  readonly discordance: number | null;

  @ApiProperty({
    description:
      'Distinct tasks among the pairs. A reading needs minTasks of them, and A/A discordance is read on them',
  })
  readonly distinctPairedTasks: number;

  @ApiProperty({
    nullable: true,
    type: CalibrationPassRuleResponseDto,
    description:
      'What the judge’s verdicts on these accepted tasks say about its pass threshold. Null for a rubric without claims, or a reading kept before it was measured',
  })
  readonly passRule: CalibrationPassRuleResponseDto | null;

  constructor(reading: CalibrationReadingDto) {
    this.replayId = reading.replayId;
    this.fingerprint = reading.fingerprint;
    this.rubricVersion = reading.rubricVersion;
    this.measuredAt = reading.measuredAt;
    this.runs = reading.runs;
    this.succeeded = reading.succeeded;
    this.success = reading.success;
    this.uncorrectedTasks = reading.uncorrectedTasks;
    this.sentBackRuns = reading.sentBackRuns;
    this.sentBackSucceeded = reading.sentBackSucceeded;
    this.sentBackSuccess = reading.sentBackSuccess;
    this.sentBackTasks = reading.sentBackTasks;
    this.sentBackMeasure = reading.sentBackMeasure;
    this.missedClaims = reading.missedClaims.map(
      (each) => new CalibrationClaimMissResponseDto(each),
    );
    this.referenceMisses = reading.referenceMisses;
    this.unreachedRuns = reading.unreachedRuns;
    this.conflictOnlyRuns = reading.conflictOnlyRuns;
    this.unattributedRuns = reading.unattributedRuns;
    this.pairedTasks = reading.pairedTasks;
    this.discordantTasks = reading.discordantTasks;
    this.discordance = reading.discordance;
    this.distinctPairedTasks = reading.distinctPairedTasks;
    this.passRule =
      reading.passRule && new CalibrationPassRuleResponseDto(reading.passRule);
  }
}

export class StationOracleResponseDto extends OracleReadingResponseDto {
  @ApiProperty({ format: 'date-time' })
  readonly startedAt: string;

  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'Null while it runs',
  })
  readonly endedAt: string | null;

  @ApiProperty({
    type: MoneyResponseDto,
    description:
      'What it spent so far, or in all once it ended: its runs and judging them. The calibration’s own cost leaves it out',
  })
  readonly spent: MoneyResponseDto;

  @ApiProperty({ type: MoneyResponseDto, description: 'The most it may spend' })
  readonly ceiling: MoneyResponseDto;

  constructor(oracle: StationOracleDto) {
    super(oracle);
    this.startedAt = oracle.startedAt;
    this.endedAt = oracle.endedAt;
    this.spent = new MoneyResponseDto(oracle.spent);
    this.ceiling = new MoneyResponseDto(oracle.ceiling);
  }
}

export class StationCalibrationResponseDto {
  @ApiProperty()
  readonly stationId: string;

  @ApiProperty()
  readonly setId: string;

  @ApiProperty({
    enum: CALIBRATION_STATUSES,
    description:
      'missing: never measured. stale: measured only for another config or rubric. too-few: too few tasks scored twice, or too few first runs on either side, to tell. off-live: replay success on first runs people accepted is below the standard, replay success on first runs they sent back is above it, or two repeats disagree too often, by more than sampling error. borderline: every figure that misses its bar misses it within sampling error; Spotlight first replays more of the set’s tasks, then searches with a caveat. tracks-live: searches may rely on replay scores',
  })
  readonly status: CalibrationStatus['kind'];

  @ApiProperty({
    enum: CALIBRATION_SHORTFALLS,
    isArray: true,
    description: 'What falls short when off-live or borderline',
  })
  readonly shortfalls: readonly CalibrationShortfall[];

  @ApiProperty({
    type: [CalibrationBorderlineResponseDto],
    description:
      'When borderline, each figure that misses its bar within sampling error (one standard error, Wilson), with its counts',
  })
  readonly borderlines: readonly CalibrationBorderlineResponseDto[];

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'When borderline, the caveat searches of the station carry',
  })
  readonly caveat: string | null;

  @ApiProperty({
    enum: CALIBRATION_SIDES,
    isArray: true,
    description:
      'The sides the reading decided on: accepted (first runs people accepted as they were, replays should succeed) and sent-back (first runs they sent back or corrected, replays should not). A side with fewer than minSideTasks tasks is left out, once both together reach minTasks',
  })
  readonly sidesRead: readonly CalibrationSide[];

  @ApiProperty({
    nullable: true,
    type: CalibrationReadingResponseDto,
    description:
      'The reading for the live config and rubric, or, when stale, the newest for another',
  })
  readonly reading: CalibrationReadingResponseDto | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'A replay of the live config still running that will measure it',
  })
  readonly measuringReplayId: string | null;

  @ApiProperty({
    nullable: true,
    type: StationOracleResponseDto,
    description:
      'The second replay Spotlight starts once a calibration finishes, of the live config handed each run’s answer: how much room to improve the set leaves. Kept whether or not the station was ever searched; null when none started for the live config',
  })
  readonly oracle: StationOracleResponseDto | null;

  @ApiProperty({
    description:
      'Whether searches wait until replay tracks live, or only report it',
  })
  readonly refuses: boolean;

  @ApiProperty({ example: 0.7 })
  readonly minSuccess: number;

  @ApiProperty({ example: 0.3 })
  readonly maxSentBackSuccess: number;

  @ApiProperty({ example: 0.2 })
  readonly maxDiscordance: number;

  @ApiProperty({ example: 10 })
  readonly minTasks: number;

  @ApiProperty({ example: 5 })
  readonly minSideTasks: number;

  @ApiProperty({ type: JudgeStatusResponseDto })
  readonly judge: JudgeStatusResponseDto;

  constructor(calibration: StationCalibrationDto) {
    this.stationId = calibration.stationId;
    this.setId = calibration.setId;
    this.status = calibration.status;
    this.shortfalls = calibration.shortfalls;
    this.borderlines = calibration.borderlines.map(
      (each) => new CalibrationBorderlineResponseDto(each),
    );
    this.caveat = calibration.caveat;
    this.sidesRead = calibration.sidesRead;
    this.reading =
      calibration.reading &&
      new CalibrationReadingResponseDto(calibration.reading);
    this.measuringReplayId = calibration.measuringReplayId;
    this.oracle =
      calibration.oracle && new StationOracleResponseDto(calibration.oracle);
    this.refuses = calibration.refuses;
    this.minSuccess = calibration.minSuccess;
    this.maxSentBackSuccess = calibration.maxSentBackSuccess;
    this.maxDiscordance = calibration.maxDiscordance;
    this.minTasks = calibration.minTasks;
    this.minSideTasks = calibration.minSideTasks;
    this.judge = new JudgeStatusResponseDto(calibration.judge);
  }
}
