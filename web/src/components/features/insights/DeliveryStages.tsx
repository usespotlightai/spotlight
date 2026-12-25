import { InsightsTile } from '@/components/features/insights/InsightsTile';
import { TileGroup } from '@/components/features/insights/TileGroup';
import { t } from '@/lib/i18n';
import {
  DELIVERY_NOTE,
  DELIVERY_SCOPE,
  type Flow,
  formatCount,
  formatMedian,
  formatSlowest,
  shownDeltaOf,
  tasksDrill,
} from '@/lib/insights';

type DeliveryStagesProps = {
  delivery: Flow['delivery'];
};

export function DeliveryStages({ delivery }: DeliveryStagesProps) {
  return (
    <TileGroup
      title={t('insights.deliveryStages.pastTheLastStation')}
      aside={DELIVERY_SCOPE}
      tooltip={DELIVERY_NOTE}
    >
      <InsightsTile
        label={t('insights.deliveryStages.pRsOpened')}
        value={formatCount(delivery.opened)}
        detail={t('insights.deliveryStages.taskToPullRequest', {
          duration: formatMedian(delivery.toPullRequest),
        })}
        tooltip={formatSlowest(delivery.toPullRequest)}
        delta={shownDeltaOf(delivery.changes.opened)}
        drill={tasksDrill(delivery.openedTaskIds)}
      />
      <InsightsTile
        label={t('insights.deliveryStages.firstHumanReviews')}
        value={formatCount(delivery.reviewed)}
        detail={t('insights.deliveryStages.pullRequestToReview', {
          duration: formatMedian(delivery.toFirstReview),
        })}
        tooltip={formatSlowest(delivery.toFirstReview)}
        delta={shownDeltaOf(delivery.changes.reviewed)}
        drill={tasksDrill(delivery.reviewedTaskIds)}
      />
      <InsightsTile
        label={t('insights.deliveryStages.pRsMerged')}
        value={formatCount(delivery.merged)}
        detail={t('insights.deliveryStages.reviewToMerge', {
          duration: formatMedian(delivery.toMerge),
        })}
        tooltip={formatSlowest(delivery.toMerge)}
        delta={shownDeltaOf(delivery.changes.merged)}
        drill={tasksDrill(delivery.mergedTaskIds)}
      />
    </TileGroup>
  );
}
