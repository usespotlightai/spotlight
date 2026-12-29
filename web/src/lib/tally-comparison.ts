import type { MeasureVerdictResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { amountIn } from '@/lib/inbox';
import {
  formatCount,
  formatShare,
  type ShownDelta,
  shownDeltaOf,
} from '@/lib/insights';
import { alertMeasureLabel } from '@/lib/station-monitoring';

export type MeasureVerdict = MeasureVerdictResponseDto;

export type ComparedRow = {
  readonly id: string;
  readonly label: string;
  readonly one: string;
  readonly other: string;
  readonly delta: ShownDelta | null;
};

const TONES: Record<MeasureVerdict['verdict'], ShownDelta['tone']> = {
  better: 'good',
  worse: 'bad',
  unchanged: 'flat',
  insufficient: 'flat',
};

const formatValue = (verdict: MeasureVerdict, value: number | null): string => {
  if (value === null) {
    return '–';
  }

  return verdict.measure === 'cost_per_run'
    ? amountIn(value, verdict.currency)
    : formatShare(value);
};

const verdictDelta = (verdict: MeasureVerdict): ShownDelta => {
  if (verdict.verdict === 'insufficient') {
    return { shown: t('insights.tallyComparison.tooFewRuns'), tone: 'flat' };
  }

  const moved = shownDeltaOf(verdict.change);

  return {
    shown:
      verdict.verdict === 'unchanged' || !moved
        ? t('insights.tallyComparison.noChange')
        : moved.shown,
    tone: TONES[verdict.verdict],
  };
};

export const comparedRows = (
  runs: { readonly one: number; readonly other: number },
  verdicts: readonly MeasureVerdict[],
): ComparedRow[] => [
  {
    id: 'runs',
    label: t('insights.tallyComparison.runs'),
    one: formatCount(runs.one),
    other: formatCount(runs.other),
    delta: null,
  },
  ...verdicts.map((verdict) => ({
    id: verdict.measure,
    label: alertMeasureLabel(verdict.measure),
    one: formatValue(verdict, verdict.before),
    other: formatValue(verdict, verdict.after),
    delta: verdictDelta(verdict),
  })),
];
