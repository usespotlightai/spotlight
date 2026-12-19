import type {
  AgentConfigOutcomeDto,
  ChangeMarkerDto,
  InsightsAgentConfigsDto,
  InsightsChangesDto,
  JudgeChangeDto,
} from '@insights/application/dto/insights-changes.dto';
import type { SizeBoundDto } from '@insights/application/dto/read-model.dto';
import {
  JUDGE_READING_SIDES,
  type JudgeReading,
} from '@insights/application/ports/judge-changes.port';
import { OUTCOME_MEASURES } from '@insights/domain/services/agent-config-comparison';
import { RUN_SIZES } from '@insights/domain/services/run-size';
import { InsightsPeriodResponseDto } from '@insights/presentation/http/dto/insights-common.response.dto';
import { MeasureVerdictResponseDto } from '@insights/presentation/http/dto/measure-verdict.response.dto';
import { InsightsConfigChangeResponseDto } from '@insights/presentation/http/dto/station-config.response.dto';
import { RunTallyResponseDto } from '@insights/presentation/http/dto/station-insights.response.dto';
import { ApiProperty } from '@nestjs/swagger';

export class ChangeMarkerResponseDto {
  @ApiProperty({ example: 'b0c7e1f4-1a2b-4c3d-9e8f-7a6b5c4d3e2f' })
  readonly lineId: string;

  @ApiProperty({ example: 'd41f0a2c-8b7e-4f19-9d3a-6c5e2b1a4f80' })
  readonly stationId: string;

  @ApiProperty({ example: 'a3f9…', description: 'The new station config' })
  readonly fingerprint: string;

  @ApiProperty({
    example: '9b1d…',
    description:
      'The config the station’s previous run that ran a config ran with; a change back to an earlier config is a change too',
  })
  readonly previousFingerprint: string;

  @ApiProperty({
    example: '2026-09-30T10:00:00.000Z',
    description: 'When the first run with the new config started',
  })
  readonly firstRunAt: string;

  @ApiProperty({ example: 'run_1', description: 'That first run' })
  readonly runId: string;

  @ApiProperty({
    type: RunTallyResponseDto,
    description:
      'The station’s runs with the config before, from its config before last changing up to this change, a run that never started placed where it ended; one that failed provisioning counts as a failed run',
  })
  readonly before: RunTallyResponseDto;

  @ApiProperty({
    type: RunTallyResponseDto,
    description:
      'The station’s runs with this config from this change up to the next one, and its runs meant to run this config that never ran it since the change before, even those that ended before this change; one that failed provisioning counts as a failed run',
  })
  readonly after: RunTallyResponseDto;

  @ApiProperty({
    type: MeasureVerdictResponseDto,
    isArray: true,
    description:
      'Each measure over the runs with the config before against the runs with this one, and whether this one did better',
  })
  readonly verdicts: readonly MeasureVerdictResponseDto[];

  @ApiProperty({
    type: InsightsConfigChangeResponseDto,
    isArray: true,
    description: 'How the new config differs from the one before it',
  })
  readonly changes: readonly InsightsConfigChangeResponseDto[];

  constructor(marker: ChangeMarkerDto) {
    this.lineId = marker.lineId;
    this.stationId = marker.stationId;
    this.fingerprint = marker.fingerprint;
    this.previousFingerprint = marker.previousFingerprint;
    this.firstRunAt = marker.firstRunAt;
    this.runId = marker.runId;
    this.before = new RunTallyResponseDto(marker.before);
    this.after = new RunTallyResponseDto(marker.after);
    this.verdicts = marker.verdicts.map(
      (each) => new MeasureVerdictResponseDto(each),
    );
    this.changes = marker.changes.map(
      (each) => new InsightsConfigChangeResponseDto(each),
    );
  }
}

export class JudgeReadingResponseDto {
  @ApiProperty({
    enum: JUDGE_READING_SIDES,
    description:
      'Replays of first runs people accepted that succeed, work people sent back that the judge passes (replays of it on readings from before R11-P3-18), or A/A discordance',
  })
  readonly side: string;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.79,
    description:
      'The share with the station’s claims; none where nothing was read',
  })
  readonly before: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.32,
    description:
      'The share with the proposed claims; none where nothing was read',
  })
  readonly after: number | null;

  @ApiProperty({ example: 0.3, description: 'The bar the share is held to' })
  readonly bar: number;

  @ApiProperty({ description: 'Whether the bar is a most rather than a least' })
  readonly atMost: boolean;

  @ApiProperty({
    nullable: true,
    type: Boolean,
    description:
      'Whether the share with the proposed claims meets the bar; none where nothing was read',
  })
  readonly meets: boolean | null;

  constructor(reading: JudgeReading) {
    this.side = reading.side;
    this.before = reading.before;
    this.after = reading.after;
    this.bar = reading.bar;
    this.atMost = reading.atMost;
    this.meets = reading.meets;
  }
}

export class JudgeChangeResponseDto {
  @ApiProperty({ example: 'b0c7e1f4-1a2b-4c3d-9e8f-7a6b5c4d3e2f' })
  readonly lineId: string;

  @ApiProperty({ example: 'd41f0a2c-8b7e-4f19-9d3a-6c5e2b1a4f80' })
  readonly stationId: string;

  @ApiProperty({
    example: '2026-12-11T10:30:47.000Z',
    description: 'When the merged change was applied to the line',
  })
  readonly appliedAt: string;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'https://github.com/acme/infra/pull/705',
  })
  readonly pullRequest: string | null;

  @ApiProperty({
    description:
      'False for judge claims a person took as Spotlight drafted them: nothing re-judged them before merge, so readings is empty',
  })
  readonly proven: boolean;

  @ApiProperty({
    type: JudgeReadingResponseDto,
    isArray: true,
    description:
      'The re-judging that proved the change before its merge: a judge scores replays, not live runs, so this is its result',
  })
  readonly readings: readonly JudgeReadingResponseDto[];

  constructor(change: JudgeChangeDto) {
    this.lineId = change.lineId;
    this.stationId = change.stationId;
    this.appliedAt = change.appliedAt;
    this.pullRequest = change.pullRequest;
    this.proven = change.proven;
    this.readings = change.readings.map(
      (each) => new JudgeReadingResponseDto(each),
    );
  }
}

export class InsightsChangesResponseDto {
  @ApiProperty({ type: InsightsPeriodResponseDto })
  readonly period: InsightsPeriodResponseDto;

  @ApiProperty({
    type: ChangeMarkerResponseDto,
    isArray: true,
    description:
      'Every station config change in the period, the oldest first, with the station’s tally before and after it',
  })
  readonly markers: readonly ChangeMarkerResponseDto[];

  @ApiProperty({
    type: JudgeChangeResponseDto,
    isArray: true,
    description:
      'Every change to a station’s judge alone applied in the period, the oldest first, with its re-judging as its result',
  })
  readonly judgeChanges: readonly JudgeChangeResponseDto[];

  constructor(changes: InsightsChangesDto) {
    this.period = new InsightsPeriodResponseDto(changes.period);
    this.markers = changes.markers.map(
      (each) => new ChangeMarkerResponseDto(each),
    );
    this.judgeChanges = changes.judgeChanges.map(
      (each) => new JudgeChangeResponseDto(each),
    );
  }
}

export class SizeBoundResponseDto {
  @ApiProperty({ enum: RUN_SIZES })
  readonly size: string;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 50,
    description:
      'The most lines a run’s changes may take out and put in to be this size; none for no limit',
  })
  readonly maxLines: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 20,
    description:
      'For a run that changed no lines, the most steps it may take to be this size; none for no limit',
  })
  readonly maxSteps: number | null;

  constructor(bound: SizeBoundDto) {
    this.size = bound.size;
    this.maxLines = bound.maxLines;
    this.maxSteps = bound.maxSteps;
  }
}

export class AgentConfigOutcomesResponseDto {
  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.6,
    description:
      'Runs whose resolution is accepted, of the runs whose resolution is not other',
  })
  readonly accepted: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.2,
    description:
      'Runs whose resolution is sent back, of the runs whose resolution is not other',
  })
  readonly sent_back: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.3,
    description:
      'Runs that passed their task to another station, of the runs with a human action or that passed their task',
  })
  readonly passed: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.9,
    description: 'Share of checked runs whose checks passed',
  })
  readonly checks_passed: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.5,
    description:
      'Of the runs’ tasks whose pull requests are no longer open, the share whose pull requests all merged',
  })
  readonly merged: number | null;

  constructor(outcomes: AgentConfigOutcomeDto['outcomes']) {
    this.accepted = outcomes.accepted;
    this.sent_back = outcomes.sent_back;
    this.passed = outcomes.passed;
    this.checks_passed = outcomes.checks_passed;
    this.merged = outcomes.merged;
  }
}

export class AgentConfigOutcomeResponseDto {
  @ApiProperty({ example: 'claude-code' })
  readonly harness: string;

  @ApiProperty({ nullable: true, type: String, example: 'sonnet' })
  readonly model: string | null;

  @ApiProperty({ nullable: true, type: String, example: 'high' })
  readonly effort: string | null;

  @ApiProperty({ nullable: true, type: String, example: 'careful' })
  readonly profileKey: string | null;

  @ApiProperty({ type: RunTallyResponseDto })
  readonly tally: RunTallyResponseDto;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.42,
    description:
      'What a priced run cost on average; none where no run was priced or they came in more than one currency',
  })
  readonly costPerRun: number | null;

  @ApiProperty({ nullable: true, type: String, example: 'USD' })
  readonly currency: string | null;

  @ApiProperty({
    description:
      'Whether it has a cost per run in the currency the comparison is drawn in, so it can go on the chart',
  })
  readonly priced: boolean;

  @ApiProperty({ type: AgentConfigOutcomesResponseDto })
  readonly outcomes: AgentConfigOutcomesResponseDto;

  @ApiProperty({
    enum: OUTCOME_MEASURES,
    isArray: true,
    description:
      'The outcomes this agent config sits on the cost frontier for: no other agent config with enough runs did as well or better for less',
  })
  readonly frontier: readonly string[];

  constructor(agentConfig: AgentConfigOutcomeDto) {
    this.harness = agentConfig.harness;
    this.model = agentConfig.model;
    this.effort = agentConfig.effort;
    this.profileKey = agentConfig.profileKey;
    this.tally = new RunTallyResponseDto(agentConfig.tally);
    this.costPerRun = agentConfig.costPerRun;
    this.currency = agentConfig.currency;
    this.priced = agentConfig.priced;
    this.outcomes = new AgentConfigOutcomesResponseDto(agentConfig.outcomes);
    this.frontier = [...agentConfig.frontier];
  }
}

export class InsightsAgentConfigsResponseDto {
  @ApiProperty({ type: InsightsPeriodResponseDto })
  readonly period: InsightsPeriodResponseDto;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The station the comparison was narrowed to, if any',
  })
  readonly stationId: string | null;

  @ApiProperty({
    enum: [...RUN_SIZES, null],
    nullable: true,
    description: 'The run size the comparison was narrowed to, if any',
  })
  readonly size: string | null;

  @ApiProperty({
    type: SizeBoundResponseDto,
    isArray: true,
    description:
      'How a run’s size is measured: by the lines its changes removed and added, or by its steps where it changed none',
  })
  readonly sizes: readonly SizeBoundResponseDto[];

  @ApiProperty({
    example: 3,
    description:
      'The minimum number of runs an agent config needs to sit on the frontier',
  })
  readonly minRuns: number;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'USD',
    description:
      'The currency the frontier is drawn in; agent configs priced in another are left off it',
  })
  readonly currency: string | null;

  @ApiProperty({
    type: AgentConfigOutcomeResponseDto,
    isArray: true,
    description:
      'How runs went on each harness, model, effort and profile, the most runs first',
  })
  readonly agentConfigs: readonly AgentConfigOutcomeResponseDto[];

  constructor(agentConfigs: InsightsAgentConfigsDto) {
    this.period = new InsightsPeriodResponseDto(agentConfigs.period);
    this.stationId = agentConfigs.stationId;
    this.size = agentConfigs.size;
    this.sizes = agentConfigs.sizes.map(
      (each) => new SizeBoundResponseDto(each),
    );
    this.minRuns = agentConfigs.minRuns;
    this.currency = agentConfigs.currency;
    this.agentConfigs = agentConfigs.agentConfigs.map(
      (each) => new AgentConfigOutcomeResponseDto(each),
    );
  }
}
