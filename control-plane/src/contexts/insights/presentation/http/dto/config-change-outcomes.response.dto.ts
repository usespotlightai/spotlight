import type {
  ChangeDifferenceDto,
  ChangeMeasureOutcomeDto,
  ConfigChangeOutcomeDto,
  InsightsConfigChangeOutcomesDto,
} from '@insights/application/dto/config-change-outcomes.dto';
import {
  BASELINE_RUNS,
  OUTCOME_WINDOW_RUNS,
} from '@insights/domain/services/change-outcome-verdicts';
import {
  CHANGE_MEASURES,
  CHANGE_VERDICTS,
  OUTCOME_BASELINES,
  OUTCOME_WINDOWS,
  UNCOMPARED_CAUSES,
} from '@insights/domain/value-objects/change-measure';
import { InsightsPeriodResponseDto } from '@insights/presentation/http/dto/insights-common.response.dto';
import { ApiProperty } from '@nestjs/swagger';

export class ChangeDifferenceResponseDto {
  @ApiProperty({
    example: 0.4,
    description: 'The measure after the change less the measure before it',
  })
  readonly estimate: number;

  @ApiProperty({
    example: 0.1,
    description: 'The low end of the 95% bootstrap interval of the difference',
  })
  readonly low: number;

  @ApiProperty({
    example: 0.7,
    description: 'The high end of the 95% bootstrap interval of the difference',
  })
  readonly high: number;

  constructor(difference: ChangeDifferenceDto) {
    this.estimate = difference.estimate;
    this.low = difference.low;
    this.high = difference.high;
  }
}

export class ChangeMeasureOutcomeResponseDto {
  @ApiProperty({
    enum: CHANGE_MEASURES,
    description:
      'Person messages on the task per run between the run end and the decision on it, the share of runs sent back or held as wrong, the cost per successful run (accepted or handed on), the share of runs that asked a person, or the run time in milliseconds from the start of a run to its end, with any wait for an answer. Lower is better for each. An outcome closed before a measure was added has none for it',
  })
  readonly measure: string;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.4,
    description:
      'The measure over the runs before the change; none where no run counts for it',
  })
  readonly before: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.8,
    description:
      'The measure over the runs after the change; none where no run counts for it',
  })
  readonly after: number | null;

  @ApiProperty({
    type: ChangeDifferenceResponseDto,
    nullable: true,
    description: `The difference with its interval; none below ${OUTCOME_WINDOW_RUNS} counted runs on either side, or where the costs are in different currencies`,
  })
  readonly difference: ChangeDifferenceResponseDto | null;

  @ApiProperty({
    enum: [...CHANGE_VERDICTS, null],
    nullable: true,
    description:
      'Better or worse where the whole interval is below or above zero, otherwise no clear difference. None where the measure was not compared: no difference, or an outcome a newer change superseded',
  })
  readonly verdict: string | null;

  @ApiProperty({
    enum: [...UNCOMPARED_CAUSES, null],
    nullable: true,
    description: `Why the measure has no verdict: fewer than ${OUTCOME_WINDOW_RUNS} counted runs before or after the change, costs in different currencies, no successful run to price on one side, or a newer change that took effect before the window was full. None where it has a verdict`,
  })
  readonly uncompared: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'USD',
    description: 'The currency of a cost; none for the other measures',
  })
  readonly currency: string | null;

  @ApiProperty({
    example: 30,
    description: `Runs the change is compared with that count for the measure, at most the last ${BASELINE_RUNS}`,
  })
  readonly runsBefore: number;

  @ApiProperty({
    example: OUTCOME_WINDOW_RUNS,
    description: 'Runs after the change that count for the measure',
  })
  readonly runsAfter: number;

  @ApiProperty({
    description:
      'Whether runs of each size are compared with runs of the same size. Otherwise runs of all sizes are compared together',
  })
  readonly likeWithLike: boolean;

  constructor(outcome: ChangeMeasureOutcomeDto) {
    this.measure = outcome.measure;
    this.before = outcome.before;
    this.after = outcome.after;
    this.difference = outcome.difference
      ? new ChangeDifferenceResponseDto(outcome.difference)
      : null;
    this.verdict = outcome.verdict;
    this.uncompared = outcome.uncompared;
    this.currency = outcome.currency;
    this.runsBefore = outcome.runsBefore;
    this.runsAfter = outcome.runsAfter;
    this.likeWithLike = outcome.likeWithLike;
  }
}

export class ConfigChangeOutcomeResponseDto {
  @ApiProperty({ example: 'f2c1d1a0-8e1b-4a55-9a0e-3f1b7c2d4e5f' })
  readonly id: string;

  @ApiProperty({ example: 'line_1' })
  readonly lineId: string;

  @ApiProperty({ example: 'station_1' })
  readonly stationId: string;

  @ApiProperty({
    example: 'run_1',
    description: 'The first run on the config after the change',
  })
  readonly runId: string;

  @ApiProperty({
    example: '2026-11-10T12:00:00.000Z',
    description: 'When the first run on the config after the change began',
  })
  readonly tookEffectAt: string;

  @ApiProperty({
    nullable: true,
    type: String,
    example: 'https://github.com/acme/config/pull/7',
    description:
      'The config pull request that proposed the config after the change; none where Spotlight did not propose it',
  })
  readonly pullRequest: string | null;

  @ApiProperty({
    enum: OUTCOME_WINDOWS,
    description: `Collecting until the first ${OUTCOME_WINDOW_RUNS} runs after the change have a person's verdict, then closed with one verdict for each measure. Superseded when a newer config change took effect first: the measures cover the runs before it, with no verdict`,
  })
  readonly window: string;

  @ApiProperty({
    example: 4,
    description:
      "Runs after the change with a person's verdict, up to the window",
  })
  readonly collected: number;

  @ApiProperty({
    example: OUTCOME_WINDOW_RUNS,
    description: 'Runs the window closes at',
  })
  readonly windowRuns: number;

  @ApiProperty({
    nullable: true,
    type: String,
    example: '2026-11-14T09:30:00.000Z',
    description:
      'When the window closed or a newer change superseded it; none while it collects',
  })
  readonly closedAt: string | null;

  @ApiProperty({
    enum: [...OUTCOME_BASELINES, null],
    nullable: true,
    description: `The runs the runs after the change are compared with: the last ${BASELINE_RUNS} runs on the config before the change, or, where those are fewer than ${OUTCOME_WINDOW_RUNS} and the change brings back a config that ran earlier, the last ${BASELINE_RUNS} earlier runs on that config. None while it collects`,
  })
  readonly baseline: string | null;

  @ApiProperty({
    type: [ChangeMeasureOutcomeResponseDto],
    description:
      'One outcome for each measure once the window is closed or superseded; none while it collects',
  })
  readonly measures: ChangeMeasureOutcomeResponseDto[];

  constructor(outcome: ConfigChangeOutcomeDto) {
    this.id = outcome.id;
    this.lineId = outcome.lineId;
    this.stationId = outcome.stationId;
    this.runId = outcome.runId;
    this.tookEffectAt = outcome.tookEffectAt;
    this.pullRequest = outcome.pullRequest;
    this.window = outcome.window;
    this.collected = outcome.collected;
    this.windowRuns = outcome.windowRuns;
    this.closedAt = outcome.closedAt;
    this.baseline = outcome.baseline;
    this.measures = outcome.measures.map(
      (each) => new ChangeMeasureOutcomeResponseDto(each),
    );
  }
}

export class InsightsConfigChangeOutcomesResponseDto {
  @ApiProperty({ type: InsightsPeriodResponseDto })
  readonly period: InsightsPeriodResponseDto;

  @ApiProperty({
    type: [ConfigChangeOutcomeResponseDto],
    description:
      'The outcome of each station config change that took effect in the period, newest first',
  })
  readonly outcomes: ConfigChangeOutcomeResponseDto[];

  constructor(outcomes: InsightsConfigChangeOutcomesDto) {
    this.period = new InsightsPeriodResponseDto(outcomes.period);
    this.outcomes = outcomes.outcomes.map(
      (each) => new ConfigChangeOutcomeResponseDto(each),
    );
  }
}
