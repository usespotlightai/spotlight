import type {
  InsightsStationsDto,
  StationReportDto,
  TallyDeltasDto,
  ResolutionDeltasDto,
} from '@insights/application/dto/insights.dto';
import type {
  DayTallyDto,
  TallyCountedDto,
  TallySeenDto,
} from '@insights/application/dto/read-model.dto';
import {
  RunFailureSummaryResponseDto,
  TaskFailureSummaryResponseDto,
} from '@insights/presentation/http/dto/failure-summaries.response.dto';
import {
  DeltaResponseDto,
  deltaResponseOf,
  InsightsPeriodResponseDto,
} from '@insights/presentation/http/dto/insights-common.response.dto';
import { RunTallyResponseDto } from '@insights/presentation/http/dto/station-insights.response.dto';
import { ApiProperty } from '@nestjs/swagger';

export class ResolutionDeltasResponseDto {
  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description: 'Runs whose resolution is accepted against the period before',
  })
  readonly accepted: DeltaResponseDto | null;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description: 'Runs whose resolution is sent back against the period before',
  })
  readonly sentBack: DeltaResponseDto | null;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description: 'Runs whose resolution is moved on against the period before',
  })
  readonly movedOn: DeltaResponseDto | null;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description:
      'Runs that ended Failed and that people’s verdict did not fail, against the period before',
  })
  readonly failed: DeltaResponseDto | null;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description: 'Runs whose resolution is other against the period before',
  })
  readonly other: DeltaResponseDto | null;

  constructor(changes: ResolutionDeltasDto) {
    this.accepted = deltaResponseOf(changes.accepted);
    this.sentBack = deltaResponseOf(changes.sentBack);
    this.movedOn = deltaResponseOf(changes.movedOn);
    this.failed = deltaResponseOf(changes.failed);
    this.other = deltaResponseOf(changes.other);
  }
}

export class TallyDeltasResponseDto {
  @ApiProperty({
    example: 42,
    description:
      'Runs in the period before; with none there is nothing to compare with, and every change is null',
  })
  readonly runsBefore: number;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description: 'Runs against the period before',
  })
  readonly runs: DeltaResponseDto | null;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description: 'Failed runs against the period before',
  })
  readonly failed: DeltaResponseDto | null;

  @ApiProperty({
    type: ResolutionDeltasResponseDto,
    description: 'Runs by resolution against the period before',
  })
  readonly resolutions: ResolutionDeltasResponseDto;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description:
      'The success rate against the period before, in points; none where either had no verdict',
  })
  readonly successRate: DeltaResponseDto | null;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description: 'Merged tasks against the period before',
  })
  readonly merged: DeltaResponseDto | null;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description:
      'Cost against the period before, where both were in one currency',
  })
  readonly cost: DeltaResponseDto | null;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description: 'The median run time against the period before',
  })
  readonly median: DeltaResponseDto | null;

  constructor(changes: TallyDeltasDto) {
    this.runsBefore = changes.runsBefore;
    this.runs = deltaResponseOf(changes.runs);
    this.failed = deltaResponseOf(changes.failed);
    this.resolutions = new ResolutionDeltasResponseDto(changes.resolutions);
    this.successRate = deltaResponseOf(changes.successRate);
    this.merged = deltaResponseOf(changes.merged);
    this.cost = deltaResponseOf(changes.cost);
    this.median = deltaResponseOf(changes.median);
  }
}

export class TallySeenResponseDto {
  @ApiProperty({
    example: true,
    description:
      'Whether any run was accepted this period or the period before',
  })
  readonly accepted: boolean;

  @ApiProperty({
    example: false,
    description:
      'Whether any run was sent back this period or the period before',
  })
  readonly sentBack: boolean;

  @ApiProperty({
    example: true,
    description: 'Whether any task merged this period or the period before',
  })
  readonly merged: boolean;

  constructor(seen: TallySeenDto) {
    this.accepted = seen.accepted;
    this.sentBack = seen.sentBack;
    this.merged = seen.merged;
  }
}

export class TallyCountedResponseDto {
  @ApiProperty({ example: true })
  readonly failed: boolean;

  @ApiProperty({ example: false })
  readonly stopped: boolean;

  @ApiProperty({ example: true })
  readonly checksPassed: boolean;

  @ApiProperty({ example: true })
  readonly checksFailed: boolean;

  @ApiProperty({ example: true })
  readonly accepted: boolean;

  @ApiProperty({ example: true })
  readonly sentBack: boolean;

  @ApiProperty({ example: false })
  readonly passed: boolean;

  @ApiProperty({ example: true })
  readonly merged: boolean;

  @ApiProperty({ example: false })
  readonly cancelled: boolean;

  constructor(counted: TallyCountedDto) {
    this.failed = counted.failed;
    this.stopped = counted.stopped;
    this.checksPassed = counted.checksPassed;
    this.checksFailed = counted.checksFailed;
    this.accepted = counted.accepted;
    this.sentBack = counted.sentBack;
    this.passed = counted.passed;
    this.merged = counted.merged;
    this.cancelled = counted.cancelled;
  }
}

export class DayTallyResponseDto {
  @ApiProperty({ example: '2026-09-30', description: 'A UTC day' })
  readonly day: string;

  @ApiProperty({ type: RunTallyResponseDto })
  readonly tally: RunTallyResponseDto;

  constructor(day: DayTallyDto) {
    this.day = day.day;
    this.tally = new RunTallyResponseDto(day.tally);
  }
}

export class StationReportResponseDto {
  @ApiProperty({ example: 'b0c7e1f4-1a2b-4c3d-9e8f-7a6b5c4d3e2f' })
  readonly lineId: string;

  @ApiProperty({ example: 'd41f0a2c-8b7e-4f19-9d3a-6c5e2b1a4f80' })
  readonly stationId: string;

  @ApiProperty({
    type: RunTallyResponseDto,
    description:
      'How its runs went this period, counted the same way as on the Station page',
  })
  readonly tally: RunTallyResponseDto;

  @ApiProperty({
    type: TallyDeltasResponseDto,
    description: 'How its runs moved against the period before',
  })
  readonly changes: TallyDeltasResponseDto;

  @ApiProperty({
    type: TallySeenResponseDto,
    description: 'Which of its counts were above zero in either period',
  })
  readonly seen: TallySeenResponseDto;

  @ApiProperty({
    type: DayTallyResponseDto,
    isArray: true,
    description: 'The tally per UTC day, oldest first',
  })
  readonly trend: readonly DayTallyResponseDto[];

  @ApiProperty({
    type: TaskFailureSummaryResponseDto,
    isArray: true,
    description:
      'Failures raised on its tasks, by source and code, apart from how its runs ended; a looping hook the loop guard stopped shows only here',
  })
  readonly taskFailures: readonly TaskFailureSummaryResponseDto[];

  @ApiProperty({
    type: RunFailureSummaryResponseDto,
    isArray: true,
    description: 'Its runs that failed, by why',
  })
  readonly runFailures: readonly RunFailureSummaryResponseDto[];

  constructor(report: StationReportDto) {
    this.lineId = report.lineId;
    this.stationId = report.stationId;
    this.tally = new RunTallyResponseDto(report.tally);
    this.changes = new TallyDeltasResponseDto(report.changes);
    this.seen = new TallySeenResponseDto(report.seen);
    this.trend = report.trend.map((each) => new DayTallyResponseDto(each));
    this.taskFailures = report.taskFailures.map(
      (each) => new TaskFailureSummaryResponseDto(each),
    );
    this.runFailures = report.runFailures.map(
      (each) => new RunFailureSummaryResponseDto(each),
    );
  }
}

export class InsightsStationsResponseDto {
  @ApiProperty({ type: InsightsPeriodResponseDto })
  readonly period: InsightsPeriodResponseDto;

  @ApiProperty({ type: RunTallyResponseDto, description: 'The whole team' })
  readonly team: RunTallyResponseDto;

  @ApiProperty({
    type: TallyDeltasResponseDto,
    description: 'How the whole team’s runs moved against the period before',
  })
  readonly teamChanges: TallyDeltasResponseDto;

  @ApiProperty({
    type: TallySeenResponseDto,
    description:
      'Which of the whole team’s counts were above zero in either period',
  })
  readonly teamSeen: TallySeenResponseDto;

  @ApiProperty({
    type: TallyCountedResponseDto,
    description:
      'Which of the whole team’s counts are above zero this period, so some station counted one',
  })
  readonly teamCounted: TallyCountedResponseDto;

  @ApiProperty({
    type: DayTallyResponseDto,
    isArray: true,
    description: 'The whole team’s tally per UTC day, oldest first',
  })
  readonly teamTrend: readonly DayTallyResponseDto[];

  @ApiProperty({ type: StationReportResponseDto, isArray: true })
  readonly stations: readonly StationReportResponseDto[];

  constructor(stations: InsightsStationsDto) {
    this.period = new InsightsPeriodResponseDto(stations.period);
    this.team = new RunTallyResponseDto(stations.team);
    this.teamChanges = new TallyDeltasResponseDto(stations.teamChanges);
    this.teamSeen = new TallySeenResponseDto(stations.teamSeen);
    this.teamCounted = new TallyCountedResponseDto(stations.teamCounted);
    this.teamTrend = stations.teamTrend.map(
      (each) => new DayTallyResponseDto(each),
    );
    this.stations = stations.stations.map(
      (each) => new StationReportResponseDto(each),
    );
  }
}
