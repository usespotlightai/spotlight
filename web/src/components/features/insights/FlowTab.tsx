import { DeliveryStages } from '@/components/features/insights/DeliveryStages';
import { FlowSkeleton } from '@/components/features/insights/FlowSkeleton';
import { InsightsFailed } from '@/components/features/insights/InsightsFailed';
import { NoRunsInPeriod } from '@/components/features/insights/NoRunsInPeriod';
import { StationWaits } from '@/components/features/insights/StationWaits';
import { useInsightsFlow } from '@/hooks/api/useInsightsFlow';
import { t } from '@/lib/i18n';
import {
  type InsightsPeriod,
  type StationNames,
  workStationCount,
} from '@/lib/insights';
import { failed, loading } from '@/lib/query';

type FlowTabProps = {
  slug: string;
  teamId: string;
  period: InsightsPeriod;
  names: StationNames;
};

export function FlowTab({ slug, teamId, period, names }: FlowTabProps) {
  const flow = useInsightsFlow(teamId, period);

  if (loading(flow)) {
    return <FlowSkeleton stations={workStationCount(names)} />;
  }

  if (failed(flow) || !flow.data) {
    return (
      <InsightsFailed
        what={t('insights.flowTab.loadErrorSubject')}
        query={flow}
      />
    );
  }

  const { flow: now } = flow.data;

  if (
    now.stations.length === 0 &&
    now.delivery.opened === 0 &&
    now.delivery.merged === 0
  ) {
    return (
      <NoRunsInPeriod slug={slug} teamId={teamId}>
        {t('insights.flowTab.empty')}
      </NoRunsInPeriod>
    );
  }

  return (
    <div className="flex flex-col gap-10">
      {now.stations.length > 0 && (
        <StationWaits
          slug={slug}
          teamId={teamId}
          stations={now.stations}
          names={names}
        />
      )}

      <DeliveryStages delivery={now.delivery} />
    </div>
  );
}
