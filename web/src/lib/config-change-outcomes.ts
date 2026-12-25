import type {
  ChangeMeasureOutcomeResponseDto,
  ConfigChangeOutcomeResponseDto,
  InsightsConfigChangeOutcomesResponseDto,
} from '@/lib/api';
import { t } from '@/lib/i18n';
import { spentIn } from '@/lib/inbox';
import { formatDuration } from '@/lib/insights';
import type { ChangeAt } from '@/lib/insights-changes';
import { formatPercent } from '@/lib/percent';

export type ConfigChangeOutcomes = InsightsConfigChangeOutcomesResponseDto;

export type ConfigChangeOutcome = ConfigChangeOutcomeResponseDto;

export type ChangeMeasureOutcome = ChangeMeasureOutcomeResponseDto;

type ChangeMeasureName = ChangeMeasureOutcome['measure'];

type ChangeVerdict = NonNullable<ChangeMeasureOutcome['verdict']>;

const MEASURE_LABELS: Readonly<Record<ChangeMeasureName, string>> = {
  'follow-ups-per-run': t(
    'stations.configChangeOutcomes.measure.followUpsPerRun',
  ),
  'sent-back-or-held-rate': t(
    'stations.configChangeOutcomes.measure.sentBackOrHeld',
  ),
  'cost-per-successful-run': t(
    'stations.configChangeOutcomes.measure.costPerSuccessfulRun',
  ),
  'asked-a-person-rate': t('stations.configChangeOutcomes.measure.askedPerson'),
  'run-time': t('stations.configChangeOutcomes.measure.runTime'),
};

export type ShownVerdict = ChangeVerdict | 'not-compared';

const VERDICT_LABELS: Readonly<Record<ShownVerdict, string>> = {
  better: t('stations.configChangeOutcomes.verdict.better'),
  worse: t('stations.configChangeOutcomes.verdict.worse'),
  'no-clear-difference': t(
    'stations.configChangeOutcomes.verdict.noClearDifference',
  ),
  'not-compared': t('stations.configChangeOutcomes.verdict.notCompared'),
};

export const shownVerdictOf = (
  measure: ChangeMeasureOutcome,
): { verdict: ShownVerdict; label: string } => {
  const verdict: ShownVerdict = measure.verdict ?? 'not-compared';

  return { verdict, label: VERDICT_LABELS[verdict] };
};

export const outcomeOfChange = (
  outcomes: ConfigChangeOutcomes,
  change: ChangeAt,
): ConfigChangeOutcome | null =>
  outcomes.outcomes.find(
    (each) =>
      each.stationId === change.stationId && each.runId === change.runId,
  ) ?? null;

export const measureLabel = (measure: ChangeMeasureOutcome): string =>
  MEASURE_LABELS[measure.measure];

export const verdictLabel = (verdict: ShownVerdict): string =>
  VERDICT_LABELS[verdict];

const amountOf = (measure: ChangeMeasureOutcome, value: number): string => {
  switch (measure.measure) {
    case 'follow-ups-per-run':
      return value.toFixed(2);
    case 'sent-back-or-held-rate':
    case 'asked-a-person-rate':
      return formatPercent(value);
    case 'run-time':
      return formatDuration(Math.round(value));
    case 'cost-per-successful-run':
      return measure.currency === null
        ? value.toFixed(2)
        : spentIn(value, measure.currency);
  }
};

export const formatMeasureValue = (
  measure: ChangeMeasureOutcome,
  value: number | null,
): string => (value === null ? '–' : amountOf(measure, value));

const signed = (measure: ChangeMeasureOutcome, value: number): string => {
  const shown = amountOf(measure, Math.abs(value));

  if (value > 0) {
    return `+${shown}`;
  }

  return value < 0 ? `-${shown}` : shown;
};

const COUNTED_RUNS = t('stations.configChangeOutcomes.countedRunsHint');

const SAME_SIZE = t('stations.configChangeOutcomes.sameSizeHint');

const countedNote = (measure: ChangeMeasureOutcome): string =>
  [
    COUNTED_RUNS,
    ...(measure.measure === 'cost-per-successful-run'
      ? [t('stations.configChangeOutcomes.knownCostHint')]
      : []),
    ...(measure.likeWithLike ? [SAME_SIZE] : []),
  ].join(' ');

const uncomparedReason = (
  measure: ChangeMeasureOutcome,
  windowRuns: number,
): string | null => {
  switch (measure.uncompared) {
    case 'few-runs-before':
      return t('stations.configChangeOutcomes.uncompared.fewRunsBefore', {
        count: measure.runsBefore,
        windowRuns,
        note: countedNote(measure),
      });
    case 'few-runs-after':
      return t('stations.configChangeOutcomes.uncompared.fewRunsAfter', {
        count: measure.runsAfter,
        windowRuns,
        note: countedNote(measure),
      });
    case 'mixed-currencies':
      return t('stations.configChangeOutcomes.uncompared.mixedCurrencies');
    case 'no-successful-run':
      return t('stations.configChangeOutcomes.uncompared.noSuccessfulRun');
    case 'superseded':
      return t('stations.configChangeOutcomes.uncompared.superseded');
    case null:
      return null;
  }
};

export const measureNote = (
  measure: ChangeMeasureOutcome,
  windowRuns: number,
): string => {
  const runs = t('stations.configChangeOutcomes.runsBeforeAndAfter', {
    count: measure.runsBefore,
    runsAfter: measure.runsAfter,
  });
  const compared = measure.likeWithLike
    ? t('stations.configChangeOutcomes.comparedBySize')
    : t('stations.configChangeOutcomes.comparedAcrossSizes');

  return measure.difference
    ? t('stations.configChangeOutcomes.differenceInterval', {
        low: signed(measure, measure.difference.low),
        high: signed(measure, measure.difference.high),
        runs,
        compared,
      })
    : t('stations.configChangeOutcomes.notComparedReason', {
        reason: uncomparedReason(measure, windowRuns) ?? runs,
      });
};

const comparedRunsOf = (outcome: ConfigChangeOutcome): number =>
  Math.max(0, ...outcome.measures.map((each) => each.runsBefore));

export const comparedWithNote = (outcome: ConfigChangeOutcome): string => {
  const count = comparedRunsOf(outcome);
  const first = outcome.measures.at(0);
  const note = first === undefined ? COUNTED_RUNS : countedNote(first);

  return outcome.baseline === 'restored-config'
    ? t('stations.configChangeOutcomes.comparedWithRestored', {
        count,
        note,
      })
    : t('stations.configChangeOutcomes.comparedWithRuns', {
        count,
        note,
      });
};

export const notComparedNote = (
  outcome: ConfigChangeOutcome,
): string | null => {
  const reason =
    outcome.measures
      .map((each) => uncomparedReason(each, outcome.windowRuns))
      .find((each) => each !== null) ?? null;

  return reason !== null &&
    outcome.measures.every((each) => each.uncompared !== null)
    ? t('stations.configChangeOutcomes.changeNotCompared', {
        reason,
      })
    : null;
};

export const windowLabel = (outcome: ConfigChangeOutcome): string =>
  t('stations.configChangeOutcomes.collectedOfRuns', {
    collected: outcome.collected,
    count: outcome.windowRuns,
  });

export const OUTCOME_NOTE = t('stations.configChangeOutcomes.hint');

export const SUPERSEDED_NOTE = t(
  'stations.configChangeOutcomes.supersededHint',
);
