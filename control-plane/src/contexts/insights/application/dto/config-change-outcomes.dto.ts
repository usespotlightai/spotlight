import type { PeriodDto } from '@insights/application/dto/insights.dto';
import type { ConfigChangeOutcome } from '@insights/domain/aggregates/config-change-outcome.aggregate';
import { OUTCOME_WINDOW_RUNS } from '@insights/domain/services/change-outcome-verdicts';
import type {
  ChangeMeasure,
  ChangeVerdict,
  OutcomeBaseline,
  OutcomeWindow,
  UncomparedCause,
} from '@insights/domain/value-objects/change-measure';

export interface ChangeDifferenceDto {
  readonly estimate: number;
  readonly low: number;
  readonly high: number;
}

export interface ChangeMeasureOutcomeDto {
  readonly measure: ChangeMeasure;
  readonly before: number | null;
  readonly after: number | null;
  readonly difference: ChangeDifferenceDto | null;
  readonly verdict: ChangeVerdict | null;
  readonly uncompared: UncomparedCause | null;
  readonly currency: string | null;
  readonly runsBefore: number;
  readonly runsAfter: number;
  readonly likeWithLike: boolean;
}

export interface ConfigChangeOutcomeDto {
  readonly id: string;
  readonly lineId: string;
  readonly stationId: string;
  readonly runId: string;
  readonly tookEffectAt: string;
  readonly pullRequest: string | null;
  readonly window: OutcomeWindow;
  readonly collected: number;
  readonly windowRuns: number;
  readonly closedAt: string | null;
  readonly baseline: OutcomeBaseline | null;
  readonly measures: readonly ChangeMeasureOutcomeDto[];
}

export interface InsightsConfigChangeOutcomesDto {
  readonly period: PeriodDto;
  readonly outcomes: readonly ConfigChangeOutcomeDto[];
}

export const configChangeOutcomeDtoOf = (
  outcome: ConfigChangeOutcome,
): ConfigChangeOutcomeDto => ({
  id: outcome.id.value,
  lineId: outcome.station.lineId.value,
  stationId: outcome.station.stationId.value,
  runId: outcome.change.firstRunId.value,
  tookEffectAt: outcome.change.tookEffectAt.toISOString(),
  pullRequest: outcome.pullRequest?.value ?? null,
  window: outcome.window,
  collected: outcome.collected,
  windowRuns: OUTCOME_WINDOW_RUNS,
  closedAt: outcome.closing?.at.toISOString() ?? null,
  baseline: outcome.closing?.baseline ?? null,
  measures: outcome.closing?.measures ?? [],
});
