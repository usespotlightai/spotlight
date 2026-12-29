import type {
  ConfigMarkerDto,
  DayOutputDto,
  HeadlineDeltasDto,
  HeadlineDto,
  InsightsOverviewDto,
  LeftOutRunsDto,
  StationWorthImprovingDto,
} from '@insights/application/dto/insights.dto';
import type { SignalReadingDto } from '@insights/application/dto/read-model.dto';
import { STATION_SIGNALS } from '@insights/domain/services/station-ranking';
import {
  LEFT_OUT_CAUSES,
  type LeftOutCause,
} from '@insights/domain/value-objects/left-out-cause';
import {
  DeltaResponseDto,
  deltaResponseOf,
  InsightsPeriodResponseDto,
  PersonNameResponseDto,
  SpreadResponseDto,
} from '@insights/presentation/http/dto/insights-common.response.dto';
import { PurposeSliceResponseDto } from '@insights/presentation/http/dto/insights-cost.response.dto';
import { ApiProperty } from '@nestjs/swagger';
import { MoneyResponseDto } from '@platform/http/dto/money.response.dto';

export class HeadlineResponseDto {
  @ApiProperty({
    type: MoneyResponseDto,
    nullable: true,
    description:
      'Everything the team’s runs cost, as on the Cost tab: its stations’ and Agent chats’ runs, and the runs Spotlight ran for it, such as change stacks, judging, replays and searches; none where nothing was priced or prices came in more than one currency',
  })
  readonly spend: MoneyResponseDto | null;

  @ApiProperty({
    example: 1,
    description: 'Runs that ran with no price',
  })
  readonly unpriced: number;

  @ApiProperty({
    example: false,
    description:
      'Whether the priced runs came in more than one currency, so nothing was summed',
  })
  readonly mixedCurrencies: boolean;

  @ApiProperty({
    example: 64,
    description: 'Runs that ended in the period and ran',
  })
  readonly runs: number;

  @ApiProperty({ example: 21, description: 'Tasks those runs worked' })
  readonly tasks: number;

  @ApiProperty({ example: 12, description: 'Pull requests merged' })
  readonly mergedPullRequests: number;

  @ApiProperty({ example: 2, description: 'Pull requests closed unmerged' })
  readonly closedPullRequests: number;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.86,
    description:
      'Of the pull requests merged or closed in the period, the share merged',
  })
  readonly mergeRate: number | null;

  @ApiProperty({
    type: MoneyResponseDto,
    nullable: true,
    description: 'All spend over merged pull requests',
  })
  readonly costPerMerge: MoneyResponseDto | null;

  @ApiProperty({
    type: SpreadResponseDto,
    description:
      'For pull requests merged in the period, the time from their task opening to the merge',
  })
  readonly taskToMerge: SpreadResponseDto;

  @ApiProperty({
    example: 40,
    description:
      'What people did with the tasks worked in the period: moves, answers, approvals, dismissals, sends-back, and holds that end with the reason The line got it wrong',
  })
  readonly actions: number;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 1.9,
    description:
      'Actions per task worked: what people did with the tasks, approvals included',
  })
  readonly actionsPerTask: number | null;

  @ApiProperty({
    example: 5,
    description: 'People who opened a task, acted on one or started a chat',
  })
  readonly activePeople: number;

  @ApiProperty({
    type: String,
    isArray: true,
    description: 'The tasks with a pull request merged in the period',
  })
  readonly mergedTaskIds: readonly string[];

  @ApiProperty({
    type: String,
    isArray: true,
    description: 'The active people; their names are in people',
  })
  readonly peopleIds: readonly string[];

  constructor(headline: HeadlineDto) {
    this.spend = headline.spend ? new MoneyResponseDto(headline.spend) : null;
    this.unpriced = headline.unpriced;
    this.mixedCurrencies = headline.mixedCurrencies;
    this.runs = headline.runs;
    this.tasks = headline.tasks;
    this.mergedPullRequests = headline.mergedPullRequests;
    this.closedPullRequests = headline.closedPullRequests;
    this.mergeRate = headline.mergeRate;
    this.costPerMerge = headline.costPerMerge
      ? new MoneyResponseDto(headline.costPerMerge)
      : null;
    this.taskToMerge = new SpreadResponseDto(headline.taskToMerge);
    this.actions = headline.actions;
    this.actionsPerTask = headline.actionsPerTask;
    this.activePeople = headline.activePeople;
    this.mergedTaskIds = headline.mergedTaskIds;
    this.peopleIds = headline.peopleIds;
  }
}

export class HeadlineDeltasResponseDto {
  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description:
      'Spend against the period before, where both were in one currency',
  })
  readonly spend: DeltaResponseDto | null;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description: 'Pull requests merged against the period before',
  })
  readonly mergedPullRequests: DeltaResponseDto | null;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description: 'The merge rate against the period before, in points',
  })
  readonly mergeRate: DeltaResponseDto | null;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description:
      'Cost per merged pull request against the period before, where both were in one currency',
  })
  readonly costPerMerge: DeltaResponseDto | null;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description: 'The median task to merge against the period before',
  })
  readonly taskToMerge: DeltaResponseDto | null;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description: 'Actions per task against the period before',
  })
  readonly actionsPerTask: DeltaResponseDto | null;

  @ApiProperty({
    type: DeltaResponseDto,
    nullable: true,
    description: 'Active people against the period before',
  })
  readonly activePeople: DeltaResponseDto | null;

  constructor(changes: HeadlineDeltasDto) {
    this.spend = deltaResponseOf(changes.spend);
    this.mergedPullRequests = deltaResponseOf(changes.mergedPullRequests);
    this.mergeRate = deltaResponseOf(changes.mergeRate);
    this.costPerMerge = deltaResponseOf(changes.costPerMerge);
    this.taskToMerge = deltaResponseOf(changes.taskToMerge);
    this.actionsPerTask = deltaResponseOf(changes.actionsPerTask);
    this.activePeople = deltaResponseOf(changes.activePeople);
  }
}

export class ConfigMarkerResponseDto {
  @ApiProperty({ example: 'b0c7e1f4-1a2b-4c3d-9e8f-7a6b5c4d3e2f' })
  readonly lineId: string;

  @ApiProperty({ example: 'd41f0a2c-8b7e-4f19-9d3a-6c5e2b1a4f80' })
  readonly stationId: string;

  @ApiProperty({
    example: 'a3f9…',
    description: 'The station config the station changed to',
  })
  readonly fingerprint: string;

  @ApiProperty({
    example: '9b1d…',
    description:
      'The config the station’s previous run that ran a config ran with; a change back to an earlier config is a change too',
  })
  readonly previousFingerprint: string;

  @ApiProperty({
    example: '2026-09-21T09:00:00.000Z',
    description:
      'When the first run with it started, or ended where it never started',
  })
  readonly firstRunAt: string;

  @ApiProperty({ example: '4e1e84a2-0c39-406d-bbbb-559f29e450be' })
  readonly runId: string;

  constructor(marker: ConfigMarkerDto) {
    this.lineId = marker.lineId;
    this.stationId = marker.stationId;
    this.fingerprint = marker.fingerprint;
    this.previousFingerprint = marker.previousFingerprint;
    this.firstRunAt = marker.firstRunAt;
    this.runId = marker.runId;
  }
}

export class DayOutputResponseDto {
  @ApiProperty({ example: '2026-09-30', description: 'A UTC day' })
  readonly day: string;

  @ApiProperty({
    example: 6,
    description: 'Runs that ended that day; the Runs tab lists them by day',
  })
  readonly runs: number;

  @ApiProperty({
    type: MoneyResponseDto,
    nullable: true,
    description: 'What all the team’s runs spent that day',
  })
  readonly spend: MoneyResponseDto | null;

  @ApiProperty({
    example: 1,
    description: 'Runs that ran with no price',
  })
  readonly unpriced: number;

  @ApiProperty({
    example: false,
    description:
      'Whether the priced runs came in more than one currency, so nothing was summed',
  })
  readonly mixedCurrencies: boolean;

  @ApiProperty({ example: 2, description: 'Pull requests merged that day' })
  readonly merged: number;

  @ApiProperty({
    type: String,
    isArray: true,
    description: 'The tasks with a pull request merged that day',
  })
  readonly mergedTaskIds: readonly string[];

  @ApiProperty({
    type: ConfigMarkerResponseDto,
    isArray: true,
    description:
      'Each time a station ran with a new config whose first run started that UTC day',
  })
  readonly changes: readonly ConfigMarkerResponseDto[];

  constructor(day: DayOutputDto) {
    this.day = day.day;
    this.runs = day.runs;
    this.spend = day.spend ? new MoneyResponseDto(day.spend) : null;
    this.unpriced = day.unpriced;
    this.mixedCurrencies = day.mixedCurrencies;
    this.merged = day.merged;
    this.mergedTaskIds = day.mergedTaskIds;
    this.changes = day.changes.map((each) => new ConfigMarkerResponseDto(each));
  }
}

export class SignalReadingResponseDto {
  @ApiProperty({
    enum: STATION_SIGNALS,
    description:
      'sent-back: share of runs whose resolution is sent back; checks-failed: share of checked changes that failed; run-failures: share of runs that failed or timed out; task-failures: task failures per run; cost: spend per run with a price, told once three of them have one',
  })
  readonly signal: string;

  @ApiProperty({ example: 0.4, description: 'The station, this period' })
  readonly now: number;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.1,
    description: 'The station, the period before',
  })
  readonly before: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.15,
    description: 'The whole team, this period',
  })
  readonly team: number | null;

  @ApiProperty({ description: 'It rose against the period before' })
  readonly rose: boolean;

  @ApiProperty({ description: 'It trails the team' })
  readonly trails: boolean;

  @ApiProperty({
    example: 0.15,
    description:
      'The line it crossed to be flagged: the lower of the period before and the team, each made 25% worse and, for a share, at least 5 points worse',
  })
  readonly flaggedAbove: number;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'USD',
    description:
      'The currency now, before and team are spent in, for the cost signal; none for every other signal',
  })
  readonly currency: string | null;

  constructor(reading: SignalReadingDto) {
    this.signal = reading.signal;
    this.now = reading.now;
    this.before = reading.before;
    this.team = reading.team;
    this.rose = reading.rose;
    this.trails = reading.trails;
    this.flaggedAbove = reading.flaggedAbove;
    this.currency = reading.currency;
  }
}

export class StationWorthImprovingResponseDto {
  @ApiProperty({ example: 'b0c7e1f4-1a2b-4c3d-9e8f-7a6b5c4d3e2f' })
  readonly lineId: string;

  @ApiProperty({ example: 'd41f0a2c-8b7e-4f19-9d3a-6c5e2b1a4f80' })
  readonly stationId: string;

  @ApiProperty({ example: 9, description: 'Runs it ran this period' })
  readonly runs: number;

  @ApiProperty({
    example: 2,
    description:
      'Of those runs, how many timed out; each counts as a run failure of the station',
  })
  readonly timedOut: number;

  @ApiProperty({
    type: SignalReadingResponseDto,
    isArray: true,
    description: 'What got worse, or is worse than the team',
  })
  readonly signals: readonly SignalReadingResponseDto[];

  @ApiProperty({
    example: 2.7,
    description:
      'How many times worse its worst signal is than what it is compared with, at most 10',
  })
  readonly worstBy: number;

  @ApiProperty({
    example: false,
    description:
      'Whether its priced runs, this period or the one before, came in more than one currency, so its cost was not compared',
  })
  readonly mixedCurrencies: boolean;

  constructor(station: StationWorthImprovingDto) {
    this.lineId = station.lineId;
    this.stationId = station.stationId;
    this.runs = station.runs;
    this.timedOut = station.timedOut;
    this.signals = station.signals.map(
      (each) => new SignalReadingResponseDto(each),
    );
    this.worstBy = station.worstBy;
    this.mixedCurrencies = station.mixedCurrencies;
  }
}

export class LeftOutRunsResponseDto {
  @ApiProperty({
    enum: LEFT_OUT_CAUSES,
    example: 'refused',
    description:
      'Why the runs ended outside their station’s work: refused before they started, failed in setup, lost to an infrastructure problem such as a lost runner, or cancelled',
  })
  readonly cause: LeftOutCause;

  @ApiProperty({
    example: 3,
    description: 'Runs this period that ended for that reason',
  })
  readonly runs: number;

  constructor(leftOut: LeftOutRunsDto) {
    this.cause = leftOut.cause;
    this.runs = leftOut.runs;
  }
}

export class InsightsOverviewResponseDto {
  @ApiProperty({ type: InsightsPeriodResponseDto })
  readonly period: InsightsPeriodResponseDto;

  @ApiProperty({ type: HeadlineResponseDto, description: 'This period' })
  readonly headline: HeadlineResponseDto;

  @ApiProperty({
    type: HeadlineDeltasResponseDto,
    description: 'How the headline moved against the period before, as long',
  })
  readonly changes: HeadlineDeltasResponseDto;

  @ApiProperty({
    type: DayOutputResponseDto,
    isArray: true,
    description:
      'Spend, merged pull requests and config changes per day, oldest first',
  })
  readonly output: readonly DayOutputResponseDto[];

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'USD',
    description:
      'The one currency every day’s spend was priced in; none where nothing was priced or prices came in more than one',
  })
  readonly outputCurrency: string | null;

  @ApiProperty({
    example: false,
    description: 'Whether the period’s prices came in more than one currency',
  })
  readonly outputMixedCurrencies: boolean;

  @ApiProperty({
    type: PurposeSliceResponseDto,
    isArray: true,
    description:
      'The headline spend by what it paid for, the most first; empty where it has none',
  })
  readonly spendByPurpose: readonly PurposeSliceResponseDto[];

  @ApiProperty({
    type: StationWorthImprovingResponseDto,
    isArray: true,
    description:
      'Stations with at least three runs whose signals rose against the period before or trail the team, the most signals first. Runs that ended outside their station’s work count for none of them',
  })
  readonly worthImproving: readonly StationWorthImprovingResponseDto[];

  @ApiProperty({
    type: LeftOutRunsResponseDto,
    isArray: true,
    description:
      'Runs this period that the stations’ signals leave out, by why they ended outside their station’s work, the most first',
  })
  readonly leftOut: readonly LeftOutRunsResponseDto[];

  @ApiProperty({ type: PersonNameResponseDto, isArray: true })
  readonly people: readonly PersonNameResponseDto[];

  constructor(overview: InsightsOverviewDto) {
    this.period = new InsightsPeriodResponseDto(overview.period);
    this.headline = new HeadlineResponseDto(overview.headline);
    this.changes = new HeadlineDeltasResponseDto(overview.changes);
    this.output = overview.output.map((each) => new DayOutputResponseDto(each));
    this.outputCurrency = overview.outputCurrency;
    this.outputMixedCurrencies = overview.outputMixedCurrencies;
    this.spendByPurpose = overview.spendByPurpose.map(
      (each) => new PurposeSliceResponseDto(each),
    );
    this.worthImproving = overview.worthImproving.map(
      (each) => new StationWorthImprovingResponseDto(each),
    );
    this.leftOut = overview.leftOut.map(
      (each) => new LeftOutRunsResponseDto(each),
    );
    this.people = overview.people.map(
      (each) => new PersonNameResponseDto(each),
    );
  }
}
