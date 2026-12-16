import { ApiProperty } from '@nestjs/swagger';
import { MoneyResponseDto } from '@platform/http/dto/money.response.dto';
import type {
  CalibrationPlanDto,
  PausedRestDto,
} from '@replays/application/dto/calibration-plan.dto';
import { CeilingRaiseResponseDto } from '@replays/presentation/http/dto/ceiling-raise.response.dto';
import { JudgeStatusResponseDto } from '@replays/presentation/http/dto/judge-status.response.dto';

export class PausedRestResponseDto {
  @ApiProperty({ description: 'The paused calibration a start resumes' })
  readonly replayId: string;

  @ApiProperty({ description: 'The runs it has left to replay' })
  readonly runs: number;

  @ApiProperty({
    type: MoneyResponseDto,
    nullable: true,
    description:
      'What the rest needs beyond what it spent, runs and judging together; none while that waits on a raised written ceiling or a price',
  })
  readonly needed: MoneyResponseDto | null;

  constructor(rest: PausedRestDto) {
    this.replayId = rest.replayId;
    this.runs = rest.runs;
    this.needed = rest.needed && new MoneyResponseDto(rest.needed);
  }
}

export class CalibrationPlanResponseDto {
  @ApiProperty()
  readonly stationId: string;

  @ApiProperty({ description: 'The tasks of the replay set it replays' })
  readonly tasks: number;

  @ApiProperty({ description: 'Replays of each task' })
  readonly repeats: number;

  @ApiProperty({ description: 'The most replay runs it takes' })
  readonly runs: number;

  @ApiProperty({
    type: MoneyResponseDto,
    nullable: true,
    description:
      'Those runs priced by a run of the live config, and at most what the ceiling leaves them once judging’s part is kept; none until the live config is priced',
  })
  readonly expected: MoneyResponseDto | null;

  @ApiProperty({
    type: MoneyResponseDto,
    nullable: true,
    description: 'A run of the live config as it was priced; none until it is',
  })
  readonly perRun: MoneyResponseDto | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'The runs the ceiling pays for at that price beside judging them, when fewer than it plans; none otherwise',
  })
  readonly paidRuns: number | null;

  @ApiProperty({
    type: MoneyResponseDto,
    nullable: true,
    description:
      'Judging those runs twice with the station’s judge, within the ceiling with the runs; none until the judge is priced',
  })
  readonly judging: MoneyResponseDto | null;

  @ApiProperty({
    type: MoneyResponseDto,
    description:
      'The most it may spend on runs and judging: the line’s replay_check ceiling',
  })
  readonly ceiling: MoneyResponseDto;

  @ApiProperty({
    type: MoneyResponseDto,
    nullable: true,
    description:
      'What a start needs, runs and judging together, when the ceiling cannot pay for it; none when it can',
  })
  readonly needed: MoneyResponseDto | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Why a start now would not start one: a search or calibration of the station is running, or the set or the ceiling refuses it, with what to do. None when a start would start one',
  })
  readonly refusal: string | null;

  @ApiProperty({
    type: CeilingRaiseResponseDto,
    nullable: true,
    description:
      'Set when the written replay_check ceiling is too low to calibrate, or a paused calibration waits on the line’s month: propose raising it with POST …/stations/{stationId}/ceiling-raises',
  })
  readonly raise: CeilingRaiseResponseDto | null;

  @ApiProperty({
    type: PausedRestResponseDto,
    nullable: true,
    description:
      'Set when the station has a calibration paused at its ceiling: a start resumes it, paying only for the runs and judging it has left',
  })
  readonly resumes: PausedRestResponseDto | null;

  @ApiProperty({ type: JudgeStatusResponseDto })
  readonly judge: JudgeStatusResponseDto;

  constructor(plan: CalibrationPlanDto) {
    this.stationId = plan.stationId;
    this.tasks = plan.tasks;
    this.repeats = plan.repeats;
    this.runs = plan.runs;
    this.expected = plan.expected && new MoneyResponseDto(plan.expected);
    this.perRun = plan.perRun && new MoneyResponseDto(plan.perRun);
    this.paidRuns = plan.paidRuns;
    this.judging = plan.judging && new MoneyResponseDto(plan.judging);
    this.ceiling = new MoneyResponseDto(plan.ceiling);
    this.needed = plan.needed && new MoneyResponseDto(plan.needed);
    this.refusal = plan.refusal;
    this.raise = plan.raise && new CeilingRaiseResponseDto(plan.raise);
    this.resumes = plan.resumes && new PausedRestResponseDto(plan.resumes);
    this.judge = new JudgeStatusResponseDto(plan.judge);
  }
}
