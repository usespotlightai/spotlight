import { InsightsCard } from '@/components/features/insights/InsightsCard';
import { InsightsSection } from '@/components/features/insights/InsightsSection';
import { DayChart } from '@/components/features/insights/shipping/DayChart';
import { PipelineFlow } from '@/components/features/insights/shipping/PipelineFlow';
import { ReviewBots } from '@/components/features/insights/shipping/ReviewBots';
import { ReviewDepthOverTime } from '@/components/features/insights/shipping/ReviewDepthOverTime';
import { TimeToFirstReview } from '@/components/features/insights/shipping/TimeToFirstReview';
import { TimeToMerge } from '@/components/features/insights/shipping/TimeToMerge';
import { TimeToMergeByType } from '@/components/features/insights/shipping/TimeToMergeByType';
import { t } from '@/lib/i18n';
import { formatCount } from '@/lib/insights';
import type { InsightsShipping } from '@/lib/insights-shipping';
import {
  AWAITING_REVIEW_NOTE,
  HUMAN_REVIEWS_NOTE,
} from '@/lib/insights-shipping';

type ShippingPanelsProps = {
  shipping: InsightsShipping;
};

export function ShippingPanels({ shipping }: ShippingPanelsProps) {
  return (
    <>
      <InsightsSection title={t('insights.shippingPanels.whatTheAgentsShip')}>
        <PipelineFlow flow={shipping.pipeline} />
        <div className="grid gap-x-12 gap-y-10 @4xl/pane:grid-cols-2">
          <TimeToMerge
            now={shipping.toMerge}
            changes={shipping.toMergeChanges}
            days={shipping.mergeDays}
          />
          <TimeToMergeByType merges={shipping} />
        </div>
        <ReviewDepthOverTime
          weeks={shipping.depth}
          totals={shipping.depthTotals}
        />
      </InsightsSection>

      <InsightsSection title={t('insights.shippingPanels.reviewAndApproval')}>
        <div className="grid gap-x-12 gap-y-10 @4xl/pane:grid-cols-2">
          <TimeToFirstReview days={shipping.reviewDays} />
          <InsightsCard
            flat
            title={t('insights.shippingPanels.pRsAwaitingFirstReview')}
            description={AWAITING_REVIEW_NOTE}
          >
            <DayChart
              label={t('insights.shippingPanels.pullRequestsAwaitingAFirst')}
              points={shipping.reviewDays.map((each) => ({
                day: each.day,
                awaiting: each.awaiting,
              }))}
              series={[
                {
                  key: 'awaiting',
                  label: t('insights.shippingPanels.awaiting'),
                  color: 'var(--chart-primary)',
                  as: 'line',
                },
              ]}
              format={formatCount}
              legend={false}
            />
          </InsightsCard>
        </div>
        <div className="grid gap-x-12 gap-y-10 @4xl/pane:grid-cols-2">
          <ReviewBots bots={shipping.bots} />
          <InsightsCard
            flat
            title={t('insights.shippingPanels.humanReviews')}
            description={HUMAN_REVIEWS_NOTE}
          >
            <DayChart
              label={t('insights.shippingPanels.reviewsByPeopleDayBy')}
              points={shipping.reviewDays.map((each) => ({
                day: each.day,
                reviews: each.humanReviews,
              }))}
              series={[
                {
                  key: 'reviews',
                  label: t('insights.shippingPanels.reviews'),
                  color: 'var(--chart-3)',
                  as: 'bar',
                },
              ]}
              format={formatCount}
              legend={false}
            />
          </InsightsCard>
        </div>
      </InsightsSection>
    </>
  );
}
