import { SPOTLIGHT_SHARE_SERIES } from '@/components/features/insights/chart-series';
import { StackedRows } from '@/components/features/insights/StackedRows';
import { Translated } from '@/components/shared/Translated';
import { formatDay } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import { formatShare } from '@/lib/insights';
import type { WeekShare } from '@/lib/insights-pull-requests';

export function SpotlightShareChart({
  weeks,
}: {
  weeks: readonly WeekShare[];
}) {
  const most = Math.max(1, ...weeks.map((week) => week.merged));

  return (
    <figure data-slot="spotlightShare-chart" className="flex flex-col gap-2">
      <figcaption className="flex flex-wrap items-center gap-3 text-muted-foreground text-xs">
        {SPOTLIGHT_SHARE_SERIES.map((series) => (
          <span key={series.key} className="flex items-center gap-1">
            <span
              aria-hidden
              className="size-2 rounded-sm"
              style={{ background: series.fill }}
            />
            {series.label}
          </span>
        ))}
      </figcaption>

      <StackedRows
        label={t('insights.spotlightShareChart.pullRequestsMergedEachWeek')}
        rows={weeks.map((week) => ({
          key: week.week,
          label: formatDay(week.week),
          segments: SPOTLIGHT_SHARE_SERIES.map((series) => ({
            key: series.key,
            value: week[series.key],
            color: series.fill,
          })),
          length: week.merged / most,
          figure: (
            <Translated
              message="insights.spotlightShareChart.mergedCount"
              parts={{
                number: <span className="text-foreground" />,
                unit: <span className="text-muted-foreground" />,
              }}
              values={{ merged: week.merged }}
            />
          ),
          tooltip: {
            title: t('insights.spotlightShareChart.weekOf', {
              week: formatDay(week.week),
            }),
            rows: [
              ...SPOTLIGHT_SHARE_SERIES.map((series): [string, string] => [
                series.label,
                `${week[series.key]}`,
              ]),
              [
                t('insights.spotlightShareChart.spotlightsShare'),
                formatShare(week.rate),
              ],
            ],
          },
        }))}
      />
    </figure>
  );
}
