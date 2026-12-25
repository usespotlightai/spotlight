import { ROUND_FILLS } from '@/components/features/insights/chart-series';
import { InsightsCard } from '@/components/features/insights/InsightsCard';
import {
  type StackedRow,
  StackedRows,
} from '@/components/features/insights/StackedRows';
import { Translated } from '@/components/shared/Translated';
import { WithTooltip } from '@/components/shared/WithTooltip';
import { formatDay } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import { formatShare } from '@/lib/insights';
import {
  DEPTH_OVER_TIME_NOTE,
  type DepthWeek,
  formatRounds,
  ROUNDS,
  type RoundsCount,
  SPOTLIGHT_AND_PEOPLE,
} from '@/lib/insights-shipping';

const rowOf = (week: DepthWeek): StackedRow => ({
  key: week.week,
  label: formatDay(week.week),
  segments: ROUNDS.map((rounds) => ({
    key: rounds,
    value: week[rounds] ?? 0,
    color: ROUND_FILLS[rounds],
  })),
  length: week.merged > 0 ? 1 : 0,
  figure: (
    <Translated
      message="insights.reviewDepthOverTime.mergedCount"
      parts={{
        number: <span className="text-foreground" />,
        unit: <span className="text-muted-foreground" />,
      }}
      values={{ merged: week.merged }}
    />
  ),
  tooltip: {
    title: t('insights.reviewDepthOverTime.weekOf', {
      week: formatDay(week.week),
    }),
    rows: [
      [t('insights.reviewDepthOverTime.merged'), `${week.merged}`],
      ...ROUNDS.map((rounds): [string, string] => [
        formatRounds(rounds),
        formatShare(week[rounds]),
      ]),
    ],
  },
});

export function ReviewDepthOverTime({
  weeks,
  totals,
}: {
  weeks: readonly DepthWeek[];
  totals: readonly RoundsCount[];
}) {
  return (
    <InsightsCard
      flat
      title={t('insights.reviewDepthOverTime.reviewDepthByWeek')}
      description={DEPTH_OVER_TIME_NOTE}
      actions={
        <span className="text-muted-foreground text-xs">
          {SPOTLIGHT_AND_PEOPLE}
        </span>
      }
    >
      <figure
        aria-label={t('insights.reviewDepthOverTime.reviewDepthWeekByWeek')}
        className="flex flex-col gap-2"
      >
        <figcaption>
          <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            {totals.map((total) => (
              <WithTooltip
                key={total.rounds}
                tooltip={t('insights.reviewDepthOverTime.mergedInThePeriod', {
                  merged: total.merged,
                })}
              >
                <div className="flex cursor-default items-center gap-1.5">
                  <span
                    aria-hidden
                    className="size-2 shrink-0 rounded-sm"
                    style={{ background: ROUND_FILLS[total.rounds] }}
                  />
                  <dt className="text-muted-foreground">
                    {formatRounds(total.rounds)}
                  </dt>
                  <dd className="text-foreground tabular-nums">
                    {formatShare(total.rate)}
                  </dd>
                </div>
              </WithTooltip>
            ))}
          </dl>
        </figcaption>
        <StackedRows
          label={t('insights.reviewDepthOverTime.mergedPullRequestsByReview')}
          rows={weeks.map(rowOf)}
        />
      </figure>
    </InsightsCard>
  );
}
