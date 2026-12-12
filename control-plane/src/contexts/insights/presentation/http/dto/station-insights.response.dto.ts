import type {
  RunTallyDto,
  TallyRatesDto,
  ResolutionCountsDto,
  ResolutionSharesDto,
  StationOutcomeCountsDto,
} from '@insights/application/dto/read-model.dto';
import type {
  RunOutcomeDto,
  RunUsageDto,
} from '@insights/application/dto/run-outcome.dto';
import type {
  ConfigInForceDto,
  FingerprintGroupDto,
  StationConfigPullRequestDto,
  StationInsightsDto,
} from '@insights/application/dto/station-insights.dto';
import { CHECK_VERDICTS } from '@insights/domain/value-objects/check-verdict';
import { RUN_HUMAN_ACTIONS } from '@insights/domain/value-objects/person-action.vo';
import { PULL_REQUEST_STATES } from '@insights/domain/value-objects/pull-request-state';
import { RUN_ENDINGS } from '@insights/domain/value-objects/run-ending';
import { RUN_RESOLUTIONS } from '@insights/domain/value-objects/run-resolution';
import {
  RunFailureSummaryResponseDto,
  TaskFailureSummaryResponseDto,
} from '@insights/presentation/http/dto/failure-summaries.response.dto';
import {
  InsightsConfigChangeResponseDto,
  InsightsStationConfigResponseDto,
} from '@insights/presentation/http/dto/station-config.response.dto';
import { ApiProperty } from '@nestjs/swagger';
import { MoneyResponseDto } from '@platform/http/dto/money.response.dto';

export class StationRunUsageResponseDto {
  @ApiProperty({ nullable: true, type: Number, example: 184_000 })
  readonly ms: number | null;

  @ApiProperty({ example: 42 })
  readonly steps: number;

  @ApiProperty({ example: 1 })
  readonly errors: number;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 120_000,
    description: 'Tokens of context used',
  })
  readonly contextTokens: number | null;

  @ApiProperty({ nullable: true, type: Number, example: 0.42 })
  readonly cost: number | null;

  @ApiProperty({ nullable: true, type: String, example: 'USD' })
  readonly currency: string | null;

  constructor(usage: RunUsageDto) {
    this.ms = usage.ms;
    this.steps = usage.steps;
    this.errors = usage.errors;
    this.contextTokens = usage.contextTokens;
    this.cost = usage.cost;
    this.currency = usage.currency;
  }
}

export class HumanActionResponseDto {
  @ApiProperty({ enum: RUN_HUMAN_ACTIONS })
  readonly kind: string;

  @ApiProperty({ example: '2026-09-30T10:05:00.000Z' })
  readonly at: string;

  constructor(action: { kind: string; at: string }) {
    this.kind = action.kind;
    this.at = action.at;
  }
}

export class StationPassResponseDto {
  @ApiProperty({
    example: 'd41f0a2c-8b7e-4f19-9d3a-6c5e2b1a4f80',
    description: 'The station the run passed its task to',
  })
  readonly to: string;

  @ApiProperty({ example: '2026-09-30T10:05:00.000Z' })
  readonly at: string;

  constructor(pass: { to: string; at: string }) {
    this.to = pass.to;
    this.at = pass.at;
  }
}

export class StationRunOutcomeResponseDto {
  @ApiProperty({ example: '4e1e84a2-0c39-406d-bbbb-559f29e450be' })
  readonly runId: string;

  @ApiProperty({ example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13' })
  readonly taskId: string;

  @ApiProperty({ example: '2026-09-30T10:00:00.000Z' })
  readonly endedAt: string;

  @ApiProperty({ enum: RUN_ENDINGS })
  readonly ending: string;

  @ApiProperty({
    enum: RUN_RESOLUTIONS,
    description:
      'What came of the run: failed, sent back, accepted, moved on (the run completed, then passed its task to another station or a person started its task), or other. Sent back: the run’s deciding action is a send back (a person wrote to the run after it ended or reopened its task), or a hold that ended with the reason The line got it wrong',
  })
  readonly resolution: string;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'exited',
    description: 'Why it failed, where it did',
  })
  readonly failure: string | null;

  @ApiProperty({
    example: 2,
    description:
      'The number of this run at its station on the task: 1 plus the earlier runs there that completed or failed. Every stay at the station counts.',
  })
  readonly runNumber: number;

  @ApiProperty({ type: StationRunUsageResponseDto, nullable: true })
  readonly usage: StationRunUsageResponseDto | null;

  @ApiProperty({
    enum: [...CHECK_VERDICTS, null],
    nullable: true,
    description: 'How its change fared when checked, if it was',
  })
  readonly checks: string | null;

  @ApiProperty({
    type: HumanActionResponseDto,
    nullable: true,
    description:
      'The run’s deciding action: the first start, park, accept, send back, or hold that ended with the reason The line got it wrong, credited to the run; or else the first answer to it',
  })
  readonly humanAction: HumanActionResponseDto | null;

  @ApiProperty({
    type: StationPassResponseDto,
    nullable: true,
    description: 'The station the run passed its task to, if it did',
  })
  readonly passed: StationPassResponseDto | null;

  @ApiProperty({
    enum: [...PULL_REQUEST_STATES, null],
    nullable: true,
    description:
      'The combined status of the task’s pull requests, if it opened any: open while one is open, merged when all merged, else closed',
  })
  readonly pullRequestState: string | null;

  constructor(outcome: RunOutcomeDto) {
    this.runId = outcome.runId;
    this.taskId = outcome.taskId;
    this.endedAt = outcome.endedAt;
    this.ending = outcome.ending;
    this.resolution = outcome.resolution;
    this.failure = outcome.failure;
    this.runNumber = outcome.runNumber;
    this.usage = outcome.usage
      ? new StationRunUsageResponseDto(outcome.usage)
      : null;
    this.checks = outcome.checks;
    this.humanAction = outcome.humanAction
      ? new HumanActionResponseDto(outcome.humanAction)
      : null;
    this.passed = outcome.passed
      ? new StationPassResponseDto(outcome.passed)
      : null;
    this.pullRequestState = outcome.pullRequestState;
  }
}

export class ResolutionCountsResponseDto {
  @ApiProperty({ example: 6, description: 'Runs whose resolution is accepted' })
  readonly accepted: number;

  @ApiProperty({
    example: 3,
    description: 'Runs whose resolution is sent back',
  })
  readonly sentBack: number;

  @ApiProperty({ example: 2, description: 'Runs whose resolution is moved on' })
  readonly movedOn: number;

  @ApiProperty({
    example: 1,
    description:
      'Runs that ended Failed and that people’s verdict did not fail',
  })
  readonly failed: number;

  @ApiProperty({ example: 1, description: 'Runs whose resolution is other' })
  readonly other: number;

  constructor(counts: ResolutionCountsDto) {
    this.accepted = counts.accepted;
    this.sentBack = counts.sentBack;
    this.movedOn = counts.movedOn;
    this.failed = counts.failed;
    this.other = counts.other;
  }
}

export class ResolutionSharesResponseDto {
  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.5,
    description:
      'Runs whose resolution is accepted, of the runs; none where none ran',
  })
  readonly accepted: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.5,
    description:
      'Runs whose resolution is sent back, of the runs; none where none ran',
  })
  readonly sentBack: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.5,
    description:
      'Runs whose resolution is moved on, of the runs; none where none ran',
  })
  readonly movedOn: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.5,
    description:
      'Runs that ended Failed and that people’s verdict did not fail, of the runs; none where none ran',
  })
  readonly failed: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.5,
    description:
      'Runs whose resolution is other, of the runs; none where none ran',
  })
  readonly other: number | null;

  constructor(shares: ResolutionSharesDto) {
    this.accepted = shares.accepted;
    this.sentBack = shares.sentBack;
    this.movedOn = shares.movedOn;
    this.failed = shares.failed;
    this.other = shares.other;
  }
}

export class StationOutcomeCountsResponseDto {
  @ApiProperty({
    example: 48,
    description:
      'Runs that succeeded at their station: a person accepted them, or they handed their work on and it did not come back through their own fault',
  })
  readonly succeeded: number;

  @ApiProperty({
    example: 113,
    description:
      'Runs whose work came back through their own fault: a person sent them back or held them, or the work they handed on came back to their station, with no cause outside the run',
  })
  readonly cameBack: number;

  @ApiProperty({
    example: 3,
    description: 'Runs with no station verdict yet',
  })
  readonly noVerdict: number;

  constructor(counts: StationOutcomeCountsDto) {
    this.succeeded = counts.succeeded;
    this.cameBack = counts.cameBack;
    this.noVerdict = counts.noVerdict;
  }
}

export class RunTallyResponseDto {
  @ApiProperty({
    example: 12,
    description: 'Runs that ran; the rest of the tally counts only these',
  })
  readonly runs: number;

  @ApiProperty({
    example: 1,
    description: 'Runs cancelled before they ran',
  })
  readonly cancelled: number;

  @ApiProperty({
    example: 2,
    description: 'Runs that ended Failed, whatever a person did next',
  })
  readonly failed: number;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.17,
    description: 'Failed runs as a fraction of the runs; none where none ran',
  })
  readonly failedRate: number | null;

  @ApiProperty({ example: 1, description: 'Runs a person stopped' })
  readonly stopped: number;

  @ApiProperty({ example: 8 })
  readonly checksPassed: number;

  @ApiProperty({ example: 1 })
  readonly checksFailed: number;

  @ApiProperty({
    type: ResolutionCountsResponseDto,
    description: 'Runs by resolution; the resolutions add up to the runs',
  })
  readonly resolutions: ResolutionCountsResponseDto;

  @ApiProperty({
    type: ResolutionSharesResponseDto,
    description: 'Each resolution as a fraction of the runs',
  })
  readonly resolutionShares: ResolutionSharesResponseDto;

  @ApiProperty({
    type: StationOutcomeCountsResponseDto,
    description:
      'Runs by station success, the rule maintenance, change outcomes and cost patterns judge a station by',
  })
  readonly stationOutcomes: StationOutcomeCountsResponseDto;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.3,
    description:
      'Succeeded runs as a fraction of the runs with a station verdict; none where none has one',
  })
  readonly successRate: number | null;

  @ApiProperty({
    example: 2,
    description: 'Runs that passed their task to another station',
  })
  readonly passed: number;

  @ApiProperty({
    example: 4,
    description: 'Tasks among these runs whose pull requests all merged',
  })
  readonly merged: number;

  @ApiProperty({
    type: MoneyResponseDto,
    nullable: true,
    description: 'What the runs cost together, where they cost one currency',
  })
  readonly cost: MoneyResponseDto | null;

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
    nullable: true,
    type: Number,
    example: 184_000,
    description: 'The median time the runs took, from their recorded usage',
  })
  readonly medianMs: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 420_000,
    description: 'The time nine in ten of the runs took no longer than',
  })
  readonly p90Ms: number | null;

  constructor(tally: RunTallyDto) {
    this.runs = tally.runs;
    this.cancelled = tally.cancelled;
    this.failed = tally.failed;
    this.failedRate = tally.failedRate;
    this.stopped = tally.stopped;
    this.checksPassed = tally.checksPassed;
    this.checksFailed = tally.checksFailed;
    this.resolutions = new ResolutionCountsResponseDto(tally.resolutions);
    this.resolutionShares = new ResolutionSharesResponseDto(
      tally.resolutionShares,
    );
    this.stationOutcomes = new StationOutcomeCountsResponseDto(
      tally.stationOutcomes,
    );
    this.successRate = tally.successRate;
    this.passed = tally.passed;
    this.merged = tally.merged;
    this.cost = tally.cost ? new MoneyResponseDto(tally.cost) : null;
    this.unpriced = tally.unpriced;
    this.mixedCurrencies = tally.mixedCurrencies;
    this.medianMs = tally.medianMs;
    this.p90Ms = tally.p90Ms;
  }
}

export class TallyRatesResponseDto {
  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.89,
    description:
      'Runs whose checks passed as a fraction of the runs checked; none where none were',
  })
  readonly checksPassed: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.33,
    description: 'Merged tasks as a fraction of the runs that ran',
  })
  readonly merged: number | null;

  constructor(rates: TallyRatesDto) {
    this.checksPassed = rates.checksPassed;
    this.merged = rates.merged;
  }
}

export class StationConfigPullRequestResponseDto {
  @ApiProperty({
    example: 'https://github.com/acme/platform/pull/42',
    description: 'The pull request’s page on GitHub',
  })
  readonly url: string;

  constructor(pullRequest: StationConfigPullRequestDto) {
    this.url = pullRequest.url;
  }
}

export class FingerprintGroupResponseDto {
  @ApiProperty({
    example: 'run_8f2c',
    description:
      'The group’s oldest listed run: the run that started its config, or for a group carrying on the config of a run from before the listing, a group with no config, or a group of a config that never ran, its oldest run',
  })
  readonly firstRunId: string;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'a3f9…',
    description:
      'The station config in force when these runs started, or for a group that never ran its config, the config its runs were meant to run; none only for runs from before the station first ran a config',
  })
  readonly fingerprint: string | null;

  @ApiProperty({
    description:
      'Whether the group’s config is one the station ran: false for runs meant for a config other than the one in force that never ran it (never started, failed to provision or cancelled), which are kept apart from the group in force',
  })
  readonly ran: boolean;

  @ApiProperty({
    description:
      'Whether its runs ran the station’s live config, as Work names it and as replays read it',
  })
  readonly live: boolean;

  @ApiProperty({ type: InsightsStationConfigResponseDto, nullable: true })
  readonly config: InsightsStationConfigResponseDto | null;

  @ApiProperty({
    type: InsightsConfigChangeResponseDto,
    isArray: true,
    description:
      'How the config differs from the last one the station ran before the group, listed or not, groups that never ran their config passed over; none where either config is not on record, or for a group carrying on the config in force',
  })
  readonly changes: readonly InsightsConfigChangeResponseDto[];

  @ApiProperty({
    type: StationConfigPullRequestResponseDto,
    nullable: true,
    description:
      'The pull request Spotlight opened that proposes the group’s config, the latest opened where it opened more than one; none where Spotlight opened none, or for a group with no config',
  })
  readonly pullRequest: StationConfigPullRequestResponseDto | null;

  @ApiProperty({
    type: StationRunOutcomeResponseDto,
    isArray: true,
    description:
      'Its runs that ended, the latest-started first, so the groups’ runs read in turn are the station’s latest-started runs',
  })
  readonly runs: readonly StationRunOutcomeResponseDto[];

  @ApiProperty({ type: RunTallyResponseDto })
  readonly tally: RunTallyResponseDto;

  @ApiProperty({ type: TallyRatesResponseDto })
  readonly rates: TallyRatesResponseDto;

  @ApiProperty({
    nullable: true,
    type: String,
    example: '2026-09-28',
    description: 'The day its earliest-ended run ended; none where none ended',
  })
  readonly firstDay: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    example: '2026-09-30',
    description: 'The day its latest-ended run ended; none where none ended',
  })
  readonly lastDay: string | null;

  constructor(group: FingerprintGroupDto) {
    this.firstRunId = group.firstRunId;
    this.fingerprint = group.fingerprint;
    this.ran = group.ran;
    this.live = group.live;
    this.config = group.config
      ? new InsightsStationConfigResponseDto(group.config)
      : null;
    this.changes = group.changes.map(
      (each) => new InsightsConfigChangeResponseDto(each),
    );
    this.pullRequest = group.pullRequest
      ? new StationConfigPullRequestResponseDto(group.pullRequest)
      : null;
    this.runs = group.runs.map(
      (each) => new StationRunOutcomeResponseDto(each),
    );
    this.tally = new RunTallyResponseDto(group.tally);
    this.rates = new TallyRatesResponseDto(group.rates);
    this.firstDay = group.firstDay;
    this.lastDay = group.lastDay;
  }
}

export class ConfigInForceResponseDto {
  @ApiProperty({
    type: Boolean,
    nullable: true,
    description:
      'Whether the config the station last ran is its live config, as Work names it; false once the live config changed and has not run yet, none where Work names no live config',
  })
  readonly live: boolean | null;

  @ApiProperty({
    type: RunTallyResponseDto,
    description:
      'One tally over the listed runs of the config the station last ran, as of the listed runs, back to its last change to another config it ran; runs meant for a config that never ran them, between, leave the config interval whole and are not counted',
  })
  readonly tally: RunTallyResponseDto;

  @ApiProperty({
    type: TaskFailureSummaryResponseDto,
    isArray: true,
    description:
      'Why tasks failed in the runs of the tally, the most raised first',
  })
  readonly taskFailures: readonly TaskFailureSummaryResponseDto[];

  @ApiProperty({
    type: RunFailureSummaryResponseDto,
    isArray: true,
    description: 'Why the runs of the tally failed, the most runs first',
  })
  readonly runFailures: readonly RunFailureSummaryResponseDto[];

  constructor(inForce: ConfigInForceDto) {
    this.live = inForce.live;
    this.tally = new RunTallyResponseDto(inForce.tally);
    this.taskFailures = inForce.taskFailures.map(
      (each) => new TaskFailureSummaryResponseDto(each),
    );
    this.runFailures = inForce.runFailures.map(
      (each) => new RunFailureSummaryResponseDto(each),
    );
  }
}

export class StationInsightsResponseDto {
  @ApiProperty({ example: 'd41f0a2c-8b7e-4f19-9d3a-6c5e2b1a4f80' })
  readonly stationId: string;

  @ApiProperty({
    type: FingerprintGroupResponseDto,
    isArray: true,
    description:
      'The station’s latest-started runs in groups, the newest first, in the order the runs started: a new group starts at every run that ran a config other than the station’s run before it that ran one, listed or not; a run meant for another config than the one in force that never ran it (never started, failed to provision or cancelled) starts or joins a group of that config that never ran, and the group in force starts again after it; a run with no config joins the group in force',
  })
  readonly groups: readonly FingerprintGroupResponseDto[];

  @ApiProperty({
    type: ConfigInForceResponseDto,
    nullable: true,
    description:
      'The config the station last ran, as of the listed runs, with its tally; there under a config carried on from before the listing even when no listed run ran a config, and none when the station had run no config by the newest listed run',
  })
  readonly inForce: ConfigInForceResponseDto | null;

  constructor(insights: StationInsightsDto) {
    this.stationId = insights.stationId;
    this.groups = insights.groups.map(
      (each) => new FingerprintGroupResponseDto(each),
    );
    this.inForce = insights.inForce
      ? new ConfigInForceResponseDto(insights.inForce)
      : null;
  }
}
