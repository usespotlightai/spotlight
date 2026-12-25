import { ChartTip } from '@/components/shared/chart/ChartTip';
import type { TipPlacement } from '@/hooks/useCursorTooltip';
import { t } from '@/lib/i18n';
import { spentIn } from '@/lib/inbox';
import { formatCount, formatShare } from '@/lib/insights';
import type { ReplayedPoint } from '@/lib/insights-candidates';
import { nonEmpty } from '@/lib/non-empty';

type ReplayedPointTipProps = {
  point: ReplayedPoint;
  currency: string;
  placement?: TipPlacement;
};

export function ReplayedPointTip({
  point,
  currency,
  placement,
}: ReplayedPointTipProps) {
  return (
    <ChartTip
      placement={placement}
      note={{
        title: point.label,
        rows: [
          [
            t('insights.replayedPointTip.source'),
            t('insights.replayedPointTip.replayed'),
          ],
          [
            t('insights.replayedPointTip.replaySuccess'),
            t('insights.replayedPointTip.shareOfScoredRuns', {
              count: point.scored,
              share: formatShare(point.value),
              scored: formatCount(point.scored),
            }),
          ],
          [
            t('insights.replayedPointTip.costPerRun'),
            spentIn(point.cost, currency),
          ],
          ...(nonEmpty(point.heldOut)
            ? ([[t('insights.replayedPointTip.heldOut'), point.heldOut]] as [
                string,
                string,
              ][])
            : []),
          ...(point.frontier
            ? ([
                [
                  t('insights.replayedPointTip.bestForTheCost'),
                  t('insights.replayedPointTip.yes'),
                ],
              ] as [string, string][])
            : []),
        ],
      }}
    />
  );
}
