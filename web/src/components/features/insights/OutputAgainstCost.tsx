import { useMemo } from 'react';
import { Bar, ComposedChart, Line, Tooltip, XAxis, YAxis } from 'recharts';

import { ConfigMarkers } from '@/components/features/insights/ConfigMarkers';
import { InsightsCard } from '@/components/features/insights/InsightsCard';
import { OutputLegend } from '@/components/features/insights/OutputLegend';
import { OutputTable } from '@/components/features/insights/OutputTable';
import { ChartTip } from '@/components/shared/chart/ChartTip';
import { ResponsiveChart } from '@/components/shared/chart/ResponsiveChart';
import { type TipPlacement, useCursorTooltip } from '@/hooks/useCursorTooltip';
import { costTick } from '@/lib/chart';
import { formatDay } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import { spentIn } from '@/lib/inbox';
import { type DayOutput, OUTPUT_NOTE, type StationNames } from '@/lib/insights';
import { nonEmpty } from '@/lib/non-empty';

export const OUTPUT_CHART_HEIGHT = 200;

const spendOf = (day: DayOutput): number | null => day.spend?.amount ?? null;

const INSET = 8;

const AXIS_WIDTH = 36;

const AXIS_TICK = { fill: 'var(--chart-axis)', fontSize: 12 } as const;

const PRICED_MARGIN = { top: 8, right: INSET, bottom: 0, left: INSET };

const UNPRICED_MARGIN = { ...PRICED_MARGIN, right: INSET + AXIS_WIDTH };

export const TipContent = ({
  placement,
  active,
  payload,
  currency,
}: {
  placement: TipPlacement;
  active?: boolean;
  payload?: { payload: DayOutput }[];
  currency: string | null;
}) => {
  const day = payload?.[0]?.payload;

  if (!active || !day) {
    return null;
  }

  return (
    <ChartTip
      placement={placement}
      note={{
        title: formatDay(day.day),
        rows: [
          [
            t('insights.outputAgainstCost.spent'),
            day.spend && nonEmpty(currency)
              ? spentIn(day.spend.amount, currency)
              : '–',
          ],
          [t('insights.outputAgainstCost.runs'), `${day.runs}`],
          [t('insights.outputAgainstCost.pRsMerged'), `${day.merged}`],
        ],
      }}
    />
  );
};

type OutputAgainstCostProps = {
  slug: string;
  teamId: string;
  days: readonly DayOutput[];
  currency: string | null;
  noSpend: string;
  names: StationNames;
};

export function OutputAgainstCost({
  slug,
  teamId,
  days,
  currency,
  noSpend,
  names,
}: OutputAgainstCostProps) {
  const cursor = useCursorTooltip();
  const priced = currency !== null;
  const data = useMemo(() => [...days], [days]);
  const spendTick = useMemo(
    () => (spend: number) =>
      nonEmpty(currency) ? costTick(spend, currency) : String(spend),
    [currency],
  );

  return (
    <InsightsCard
      flat
      title={t('insights.outputAgainstCost.outputAgainstCost')}
      description={
        priced
          ? OUTPUT_NOTE
          : t('insights.outputAgainstCost.mergedPullRequestsPerDay', {
              noSpend,
            })
      }
      table={
        <OutputTable
          slug={slug}
          teamId={teamId}
          days={days}
          currency={currency}
          names={names}
        />
      }
    >
      <figure data-slot="output-chart" className="flex flex-col gap-1">
        <OutputLegend
          priced={priced}
          changed={days.some((day) => day.changes.length > 0)}
        />

        <div className="[&_*:focus:not(:focus-visible)]:outline-none">
          <div {...cursor.area}>
            <ResponsiveChart height={OUTPUT_CHART_HEIGHT}>
              <ComposedChart
                title={t('insights.outputAgainstCost.outputAgainstCost')}
                data={data}
                margin={priced ? PRICED_MARGIN : UNPRICED_MARGIN}
              >
                <XAxis
                  dataKey="day"
                  tickLine={false}
                  axisLine={{ stroke: 'var(--chart-grid)' }}
                  tick={AXIS_TICK}
                  tickFormatter={formatDay}
                  minTickGap={24}
                />
                <YAxis
                  yAxisId="merged"
                  allowDecimals={false}
                  axisLine={false}
                  tickLine={false}
                  tickCount={3}
                  width={AXIS_WIDTH}
                  tick={AXIS_TICK}
                />
                <YAxis
                  yAxisId="spend"
                  orientation="right"
                  hide={!priced}
                  axisLine={false}
                  tickLine={false}
                  tickCount={3}
                  width={AXIS_WIDTH}
                  tick={AXIS_TICK}
                  tickFormatter={spendTick}
                />
                <Tooltip
                  {...cursor.tooltip}
                  content={
                    <TipContent
                      placement={cursor.placement}
                      currency={currency}
                    />
                  }
                  cursor={{ fill: 'var(--accent)' }}
                />
                <Bar
                  yAxisId="merged"
                  dataKey="merged"
                  name={t('insights.outputAgainstCost.pRsMerged')}
                  fill="var(--chart-bar-quiet)"
                  radius={[2, 2, 0, 0]}
                  isAnimationActive={false}
                />
                {priced && (
                  <Line
                    yAxisId="spend"
                    dataKey={spendOf}
                    name={t('insights.outputAgainstCost.spend')}
                    stroke="var(--chart-line)"
                    strokeWidth={1.5}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                )}
              </ComposedChart>
            </ResponsiveChart>
          </div>
        </div>

        <ConfigMarkers
          slug={slug}
          teamId={teamId}
          days={days}
          names={names}
          inset={INSET + AXIS_WIDTH}
        />
      </figure>
    </InsightsCard>
  );
}
