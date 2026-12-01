import type {
  ChangeMeasureOutcomeResponseDto,
  ConfigChangeOutcomeResponseDto,
  InsightsConfigChangeOutcomesResponseDto,
} from '@/lib/api';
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
  'follow-ups-per-run': 'Follow-ups per run',
  'sent-back-or-held-rate': 'Sent back or held',
  'cost-per-accepted-run': 'Cost per accepted run',
  'asked-a-person-rate': 'Asked a person',
  'run-time': 'Run time',
};

export type ShownVerdict = ChangeVerdict | 'not-compared';

const VERDICT_LABELS: Readonly<Record<ShownVerdict, string>> = {
  better: 'Better',
  worse: 'Worse',
  'no-clear-difference': 'No clear difference',
  'not-compared': 'Not compared',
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
    case 'cost-per-accepted-run':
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

export const measureNote = (
  measure: ChangeMeasureOutcome,
  windowRuns: number,
): string => {
  const runs = `${measure.runsBefore} runs before and ${measure.runsAfter} after the change.`;
  const compared = measure.likeWithLike
    ? 'Runs are compared by size.'
    : 'Runs of all sizes are compared together.';

  return measure.difference
    ? `Difference: ${signed(measure, measure.difference.low)} to ${signed(measure, measure.difference.high)}, 95% interval. ${runs} ${compared}`
    : `Not compared. ${runs} A comparison needs ${windowRuns} runs on each side, and costs in one currency.`;
};

export const windowLabel = (outcome: ConfigChangeOutcome): string =>
  `${outcome.collected} of ${outcome.windowRuns} runs`;

export const OUTCOME_NOTE =
  'Spotlight compares the first runs after the change that a person accepted, sent back or held as wrong, with the runs before it. It gives a verdict for each measure when the window is full. Run time is from the start of a run to its end, with the time it waited for an answer from a person.';

export const SUPERSEDED_NOTE =
  'A newer config change took effect before the window was full. Spotlight gives no verdict for this change.';
