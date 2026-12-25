import { Scatter, ScatterChart, Tooltip, XAxis, YAxis } from 'recharts';

import { ReplayedLegend } from '@/components/features/insights/candidates/ReplayedLegend';
import {
  ReplayedPointMark,
  type ReplayedPointMarkProps,
} from '@/components/features/insights/candidates/ReplayedPointMark';
import { ReplayedPointTip } from '@/components/features/insights/candidates/ReplayedPointTip';
import { PointLabels } from '@/components/shared/chart/PointLabels';
import { ResponsiveChart } from '@/components/shared/chart/ResponsiveChart';
import { type TipPlacement, useCursorTooltip } from '@/hooks/useCursorTooltip';
import { useDotHover } from '@/hooks/useDotHover';
import { AXIS_TITLE, costTick } from '@/lib/chart';
import { t } from '@/lib/i18n';
import { formatShare } from '@/lib/insights';
import {
  BEST_VALUE,
  type ReplayedPoint,
  replayedFrontiersOf,
} from '@/lib/insights-candidates';

const HEIGHT = 280;

const LIVE_CONFIG = t('insights.replayedScatter.liveConfig');

const TICKS = [0, 0.25, 0.5, 0.75, 1];

const TipContent = ({
  placement,
  active,
  payload,
  currency,
}: {
  placement: TipPlacement;
  active?: boolean;
  payload?: { payload: ReplayedPoint }[];
  currency: string;
}) => {
  const point = payload?.[0]?.payload;

  return active && point ? (
    <ReplayedPointTip point={point} currency={currency} placement={placement} />
  ) : null;
};

const mark = (props: ReplayedPointMarkProps) => (
  <ReplayedPointMark {...props} />
);

const labelOf = (point: ReplayedPoint) => ({
  key: point.key,
  text: point.mark === 'baseline' ? LIVE_CONFIG : point.label,
  cost: point.cost,
  value: point.value,
});

type ReplayedScatterProps = {
  points: readonly ReplayedPoint[];
  currency: string;
};

export function ReplayedScatter({ points, currency }: ReplayedScatterProps) {
  const cursor = useCursorTooltip();
  const hover = useDotHover();
  const frontiers = replayedFrontiersOf(points);
  const onFrontier = new Set(frontiers.flat());
  const rest = points.filter((each) => !onFrontier.has(each));

  return (
    <figure data-slot="replayed-scatter" className="flex flex-col gap-1">
      <div
        {...hover.area}
        className="min-w-0 flex-1 [&_*:focus:not(:focus-visible)]:outline-none"
      >
        <div {...cursor.area}>
          <ResponsiveChart height={HEIGHT}>
            <ScatterChart
              title={t('insights.replayedScatter.replaySuccessAgainstCostPer')}
              margin={{ top: 20, right: 4, bottom: 4, left: 0 }}
            >
              <XAxis
                type="number"
                dataKey="cost"
                name={t('insights.replayedScatter.costPerRun')}
                padding={{ right: 64 }}
                tickLine={false}
                axisLine={{ stroke: 'var(--chart-grid)' }}
                tick={{ fill: 'var(--chart-axis)', fontSize: 12 }}
                tickFormatter={(cost: number) => costTick(cost, currency)}
                height={40}
                label={{
                  ...AXIS_TITLE,
                  value: t('insights.replayedScatter.costPerRun'),
                  position: 'insideBottom',
                  offset: 0,
                }}
              />
              <YAxis
                type="number"
                dataKey="value"
                name={t('insights.replayedScatter.replaySuccess')}
                domain={[0, 1]}
                ticks={TICKS}
                tickLine={false}
                axisLine={false}
                width={56}
                label={{
                  ...AXIS_TITLE,
                  value: t('insights.replayedScatter.replaySuccess'),
                  angle: -90,
                  position: 'insideLeft',
                  style: { textAnchor: 'middle' },
                }}
                tick={{ fill: 'var(--chart-axis)', fontSize: 12 }}
                tickFormatter={(value: number) => formatShare(value)}
              />
              <Tooltip
                {...cursor.tooltip}
                {...hover.tooltip}
                content={
                  <TipContent
                    placement={cursor.placement}
                    currency={currency}
                  />
                }
                cursor={false}
              />
              <Scatter
                name={t('insights.replayedScatter.replayed')}
                data={rest}
                shape={mark}
                isAnimationActive={false}
              />
              {frontiers.map((frontier) => (
                <Scatter
                  key={frontier[0]?.searchId}
                  name={BEST_VALUE}
                  data={frontier}
                  shape={mark}
                  isAnimationActive={false}
                />
              ))}
              <PointLabels
                labels={[...points]
                  .sort(
                    (a, b) =>
                      Number(b.mark === 'baseline') -
                      Number(a.mark === 'baseline'),
                  )
                  .map(labelOf)}
              />
            </ScatterChart>
          </ResponsiveChart>
        </div>
      </div>
      <figcaption className="pl-14">
        <ReplayedLegend points={points} />
      </figcaption>
    </figure>
  );
}
