import { useState } from 'react';

import { AUTHOR_SERIES } from '@/components/features/insights/chart-series';
import { DeltaGlyph } from '@/components/features/insights/DeltaGlyph';
import { InsightsCard } from '@/components/features/insights/InsightsCard';
import { DayChart } from '@/components/features/insights/shipping/DayChart';
import { PercentilePicker } from '@/components/features/insights/shipping/PercentilePicker';
import { Segmented } from '@/components/shared/Segmented';
import { t } from '@/lib/i18n';
import {
  formatDuration,
  formatDurationOrNone,
  shownDeltaOf,
} from '@/lib/insights';
import { TIME_TO_MERGE_NOTE } from '@/lib/insights-pull-requests';
import {
  type ByAuthor,
  type ByAuthorChanges,
  DEFAULT_PERCENTILE,
  type MergeDay,
  mergePoints,
  type Percentile,
  SMOOTHINGS,
  type Smoothing,
} from '@/lib/insights-shipping';

type TimeToMergeProps = {
  now: ByAuthor;
  changes: ByAuthorChanges;
  days: readonly MergeDay[];
};

export function TimeToMerge({ now, changes, days }: TimeToMergeProps) {
  const [percentile, setPercentile] = useState<Percentile>(DEFAULT_PERCENTILE);
  const [smoothing, setSmoothing] = useState<Smoothing>('rolling');

  return (
    <InsightsCard
      flat
      title={t('insights.timeToMerge.timeToMerge')}
      description={TIME_TO_MERGE_NOTE}
      actions={
        <div className="flex items-center gap-1.5">
          <PercentilePicker value={percentile} onChange={setPercentile} />
          <Segmented
            label={t('insights.timeToMerge.smoothing')}
            segments={SMOOTHINGS}
            value={smoothing}
            onChange={setSmoothing}
          />
        </div>
      }
    >
      <dl className="flex flex-wrap gap-x-8 gap-y-3">
        {AUTHOR_SERIES.map((author) => {
          const delta = shownDeltaOf(changes[author.key][percentile]);

          return (
            <div key={author.key} className="flex flex-col gap-1">
              <dt className="flex items-center gap-1.5 text-muted-foreground text-xs">
                <span
                  aria-hidden
                  className="size-2 rounded-sm"
                  style={{ background: author.color }}
                />
                {author.label}
              </dt>
              <dd className="flex items-baseline gap-2">
                <span className="font-medium text-foreground text-xl tabular-nums leading-7">
                  {formatDurationOrNone(now[author.key][percentile])}
                </span>
                {delta && (
                  <span className="text-sm">
                    <DeltaGlyph
                      delta={delta}
                      tooltip={t(
                        'insights.timeToMerge.againstThePreviousPeriod',
                      )}
                    />
                  </span>
                )}
              </dd>
            </div>
          );
        })}
      </dl>

      <DayChart
        label={
          smoothing === 'rolling'
            ? t('insights.timeToMerge.timeToMergeOverSevenDays', { percentile })
            : t('insights.timeToMerge.timeToMergeDayByDay', { percentile })
        }
        points={mergePoints(days, smoothing, percentile)}
        series={AUTHOR_SERIES.map((author) => ({
          ...author,
          as: 'line' as const,
        }))}
        format={formatDuration}
        durations
        legend={false}
      />
    </InsightsCard>
  );
}
