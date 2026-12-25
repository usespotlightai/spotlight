import { useState } from 'react';

import { InsightsCard } from '@/components/features/insights/InsightsCard';
import { DayChart } from '@/components/features/insights/shipping/DayChart';
import { PercentilePicker } from '@/components/features/insights/shipping/PercentilePicker';
import { Segmented } from '@/components/shared/Segmented';
import { t } from '@/lib/i18n';
import { formatDuration } from '@/lib/insights';
import {
  DEFAULT_PERCENTILE,
  FIRST_REVIEW_NOTE,
  type Percentile,
  type ReviewDay,
  SMOOTHINGS,
  type Smoothing,
} from '@/lib/insights-shipping';

export function TimeToFirstReview({ days }: { days: readonly ReviewDay[] }) {
  const [percentile, setPercentile] = useState<Percentile>(DEFAULT_PERCENTILE);
  const [smoothing, setSmoothing] = useState<Smoothing>('rolling');

  return (
    <InsightsCard
      flat
      title={t('insights.timeToFirstReview.timeToFirstReview')}
      description={FIRST_REVIEW_NOTE}
      actions={
        <div className="flex items-center gap-1.5">
          <PercentilePicker value={percentile} onChange={setPercentile} />
          <Segmented
            label={t('insights.timeToFirstReview.smoothing')}
            segments={SMOOTHINGS}
            value={smoothing}
            onChange={setSmoothing}
          />
        </div>
      }
    >
      <DayChart
        label={t('insights.timeToFirstReview.timeToFirstReviewAt', {
          percentile,
        })}
        points={days.map((each) => ({
          day: each.day,
          review: each.toFirstReview[smoothing][percentile],
        }))}
        series={[
          {
            key: 'review',
            label: t('insights.timeToFirstReview.toFirstReview'),
            color: 'var(--chart-primary)',
            as: 'line',
          },
        ]}
        format={formatDuration}
        durations
        legend={false}
      />
    </InsightsCard>
  );
}
