import { Play } from 'lucide-react';

import {
  AUTHOR_SERIES,
  ROUND_FILLS,
} from '@/components/features/insights/chart-series';
import { InsightsCardSkeleton } from '@/components/features/insights/InsightsCardSkeleton';
import { InsightsSection } from '@/components/features/insights/InsightsSection';
import { InsightsTableSkeleton } from '@/components/features/insights/InsightsTableSkeleton';
import { ChartLegend } from '@/components/features/insights/shipping/ChartLegend';
import { DayChartSkeleton } from '@/components/features/insights/shipping/DayChartSkeleton';
import { PercentilePicker } from '@/components/features/insights/shipping/PercentilePicker';
import { PIPELINE_HEIGHT } from '@/components/features/insights/shipping/PipelineFlowChart';
import { StackedRowsSkeleton } from '@/components/features/insights/StackedRowsSkeleton';
import { Segmented } from '@/components/shared/Segmented';
import { ChartSkeleton } from '@/components/shared/skeleton/ChartSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import {
  MERGE_BY_TYPE_NOTE,
  TIME_TO_MERGE_NOTE,
} from '@/lib/insights-pull-requests';
import {
  AWAITING_REVIEW_NOTE,
  DEFAULT_PERCENTILE,
  DEPTH_OVER_TIME_NOTE,
  FIRST_REVIEW_NOTE,
  FLOW_LAYOUTS,
  formatRounds,
  HUMAN_REVIEWS_NOTE,
  PIPELINE_NOTE,
  REVIEW_BOTS_NOTE,
  ROUNDS,
  SMOOTHINGS,
  SPOTLIGHT_AND_PEOPLE,
} from '@/lib/insights-shipping';
import { ignore } from '@/lib/utils';

const TYPES = 4;

const percentile = (
  <PercentilePicker value={DEFAULT_PERCENTILE} onChange={ignore} />
);

const smoothing = (
  <Segmented
    label={t('insights.shippingSkeleton.smoothing')}
    segments={SMOOTHINGS}
    value="rolling"
    onChange={ignore}
  />
);

const DEPTH_LEGEND = ROUNDS.map((rounds) => ({
  label: formatRounds(rounds),
  color: ROUND_FILLS[rounds],
}));

export function ShippingSkeleton() {
  return (
    <>
      <InsightsSection title={t('insights.shippingSkeleton.whatTheAgentsShip')}>
        <LoadingStatus
          label={t('insights.shippingSkeleton.loadingWhatTheAgentsShip')}
          className="flex flex-col gap-2"
        >
          <InsightsCardSkeleton
            flat
            switchable
            title={t('insights.shippingSkeleton.flowThroughThePipeline')}
            description={PIPELINE_NOTE}
            actions={
              <div inert className="flex items-center gap-1.5">
                <SkeletonLine className="w-32 text-xs" />
                <Segmented
                  label={t('insights.shippingSkeleton.showCodingAs')}
                  segments={FLOW_LAYOUTS}
                  value="stations"
                  onChange={ignore}
                />
                {percentile}
                <Button type="button" variant="outline" size="sm">
                  <Play aria-hidden />
                  {t('insights.shippingSkeleton.play')}
                </Button>
              </div>
            }
          >
            <ChartSkeleton height={PIPELINE_HEIGHT} />
            <div className="flex items-center gap-4 border-border border-t pt-2 text-xs">
              <SkeletonLine className="w-48" />
              <SkeletonLine className="w-40" />
            </div>
          </InsightsCardSkeleton>

          <div className="grid gap-x-12 gap-y-10 @4xl/pane:grid-cols-2">
            <InsightsCardSkeleton
              flat
              title={t('insights.shippingSkeleton.timeToMerge')}
              description={TIME_TO_MERGE_NOTE}
              actions={
                <div inert className="flex items-center gap-1.5">
                  {percentile}
                  {smoothing}
                </div>
              }
            >
              <dl className="flex flex-wrap gap-x-8 gap-y-3">
                {AUTHOR_SERIES.map((author) => (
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
                      <SkeletonLine className="w-20 text-xl leading-7" />
                      <SkeletonLine className="w-12 text-xs" />
                    </dd>
                  </div>
                ))}
              </dl>
              <DayChartSkeleton legend={AUTHOR_SERIES} />
            </InsightsCardSkeleton>

            <InsightsCardSkeleton
              flat
              title={t('insights.shippingSkeleton.timeToMergeByPR')}
              description={MERGE_BY_TYPE_NOTE}
              actions={<div inert>{percentile}</div>}
            >
              <ul className="flex flex-col gap-2">
                {Array.from({ length: TYPES }, (_, at) => (
                  <li key={at} className="flex flex-col gap-1">
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <SkeletonLine className="w-44" />
                      <SkeletonLine className="w-20" />
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <span className="h-1.5 rounded-full bg-muted" />
                      <span className="h-1 rounded-full bg-muted" />
                    </div>
                  </li>
                ))}
              </ul>
              <ChartLegend entries={AUTHOR_SERIES} />
            </InsightsCardSkeleton>
          </div>

          <InsightsCardSkeleton
            flat
            title={t('insights.shippingSkeleton.reviewDepthByWeek')}
            description={DEPTH_OVER_TIME_NOTE}
            actions={
              <span className="text-muted-foreground text-xs">
                {SPOTLIGHT_AND_PEOPLE}
              </span>
            }
          >
            <figure className="flex flex-col gap-2">
              <ChartLegend entries={DEPTH_LEGEND} />
              <StackedRowsSkeleton rows={5} />
            </figure>
          </InsightsCardSkeleton>
        </LoadingStatus>
      </InsightsSection>

      <InsightsSection title={t('insights.shippingSkeleton.reviewAndApproval')}>
        <LoadingStatus
          label={t('insights.shippingSkeleton.loadingTheReviews')}
          className="flex flex-col gap-2"
        >
          <div className="grid gap-x-12 gap-y-10 @4xl/pane:grid-cols-2">
            <InsightsCardSkeleton
              flat
              title={t('insights.shippingSkeleton.timeToFirstReview')}
              description={FIRST_REVIEW_NOTE}
              actions={
                <div inert className="flex items-center gap-1.5">
                  {percentile}
                  {smoothing}
                </div>
              }
            >
              <DayChartSkeleton />
            </InsightsCardSkeleton>
            <InsightsCardSkeleton
              flat
              title={t('insights.shippingSkeleton.pRsAwaitingFirstReview')}
              description={AWAITING_REVIEW_NOTE}
            >
              <DayChartSkeleton />
            </InsightsCardSkeleton>
          </div>
          <div className="grid gap-x-12 gap-y-10 @4xl/pane:grid-cols-2">
            <InsightsCardSkeleton
              flat
              tableOnly
              title={t('insights.shippingSkeleton.aiReviewAgents')}
              description={REVIEW_BOTS_NOTE}
            >
              <InsightsTableSkeleton
                label={t('insights.shippingSkeleton.loadingTheAIReviewAgents')}
                headers={[
                  t('insights.shippingSkeleton.agent'),
                  t('insights.shippingSkeleton.comments'),
                  t('insights.shippingSkeleton.reviews'),
                  t('insights.shippingSkeleton.resolved'),
                ]}
              />
            </InsightsCardSkeleton>
            <InsightsCardSkeleton
              flat
              title={t('insights.shippingSkeleton.humanReviews')}
              description={HUMAN_REVIEWS_NOTE}
            >
              <DayChartSkeleton />
            </InsightsCardSkeleton>
          </div>
        </LoadingStatus>
      </InsightsSection>
    </>
  );
}
