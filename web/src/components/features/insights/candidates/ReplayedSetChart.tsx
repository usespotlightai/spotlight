import { ReplayedScatter } from '@/components/features/insights/candidates/ReplayedScatter';
import { t } from '@/lib/i18n';
import { type CandidatesSet, replayedPoints } from '@/lib/insights-candidates';
import { nonEmpty } from '@/lib/non-empty';

type ReplayedSetChartProps = {
  set: CandidatesSet;
};

export function ReplayedSetChart({ set }: ReplayedSetChartProps) {
  const currency = set.chartCurrency;
  const points = replayedPoints(set);

  return (
    <>
      {points.length === 0 || !nonEmpty(currency) ? (
        <p className="py-6 text-center text-muted-foreground text-sm">
          {t('insights.replayedSetChart.nothingOnThisSetHas')}
        </p>
      ) : (
        <ReplayedScatter points={points} currency={currency} />
      )}
    </>
  );
}
