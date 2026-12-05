import { ApiProperty } from '@nestjs/swagger';
import type {
  CalibrationPassRuleDto,
  CalibrationReadingDto,
  StationCalibrationDto,
} from '@replays/application/dto/station-calibration.dto';
import {
  CALIBRATION_STATUSES,
  type CalibrationStatus,
} from '@replays/domain/services/calibration-status';
import {
  CALIBRATION_SHORTFALLS,
  type CalibrationShortfall,
} from '@replays/domain/services/replay-calibration';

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
      'Tasks scored whose replayed run, the station’s first of the task, people accepted without a correction. Success is read once there are minTasks of them',
  })
  readonly uncorrectedTasks: number;

  @ApiProperty({
    description: 'Tasks scored in two repeats of the same config: the A/A',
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
    this.pairedTasks = reading.pairedTasks;
    this.discordantTasks = reading.discordantTasks;
    this.discordance = reading.discordance;
    this.passRule =
      reading.passRule && new CalibrationPassRuleResponseDto(reading.passRule);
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
      'missing: never measured. stale: measured only for another config or rubric. too-few: too few tasks scored twice to tell. off-live: replay success on the accepted tasks, or the agreement of two repeats, is below the standard. tracks-live: searches may rely on replay scores',
  })
  readonly status: CalibrationStatus['kind'];

  @ApiProperty({
    enum: CALIBRATION_SHORTFALLS,
    isArray: true,
    description: 'What falls short when off-live',
  })
  readonly shortfalls: readonly CalibrationShortfall[];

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
    description:
      'Whether searches wait until replay tracks live, or only report it',
  })
  readonly refuses: boolean;

  @ApiProperty({ example: 0.7 })
  readonly minSuccess: number;

  @ApiProperty({ example: 0.2 })
  readonly maxDiscordance: number;

  @ApiProperty({ example: 10 })
  readonly minTasks: number;

  constructor(calibration: StationCalibrationDto) {
    this.stationId = calibration.stationId;
    this.setId = calibration.setId;
    this.status = calibration.status;
    this.shortfalls = calibration.shortfalls;
    this.reading =
      calibration.reading &&
      new CalibrationReadingResponseDto(calibration.reading);
    this.measuringReplayId = calibration.measuringReplayId;
    this.refuses = calibration.refuses;
    this.minSuccess = calibration.minSuccess;
    this.maxDiscordance = calibration.maxDiscordance;
    this.minTasks = calibration.minTasks;
  }
}
