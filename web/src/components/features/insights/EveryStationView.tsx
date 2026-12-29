import { CandidatesTab } from '@/components/features/insights/candidates/CandidatesTab';
import { ChangesTab } from '@/components/features/insights/changes/ChangesTab';
import { EveryStationSkeleton } from '@/components/features/insights/EveryStationSkeleton';
import { InsightsSection } from '@/components/features/insights/InsightsSection';
import { OVERVIEW_LAYOUT } from '@/components/features/insights/overview-layout';
import { StationsTab } from '@/components/features/insights/StationsTab';
import { useInsightsAgentConfigs } from '@/hooks/api/useInsightsAgentConfigs';
import { useInsightsCandidates } from '@/hooks/api/useInsightsCandidates';
import { useInsightsChanges } from '@/hooks/api/useInsightsChanges';
import { useInsightsStations } from '@/hooks/api/useInsightsStations';
import { t } from '@/lib/i18n';
import type { InsightsPeriod, StationNames } from '@/lib/insights';
import { EVERY_AGENT_CONFIG } from '@/lib/insights-changes';
import { loading } from '@/lib/query';

type EveryStationViewProps = {
  slug: string;
  teamId: string;
  period: InsightsPeriod;
  names: StationNames;
};

export function EveryStationView(shared: EveryStationViewProps) {
  const { teamId, period, names } = shared;
  const queries = [
    useInsightsStations(teamId, period),
    useInsightsChanges(teamId, period),
    useInsightsAgentConfigs(teamId, period, EVERY_AGENT_CONFIG),
    useInsightsCandidates(teamId, period),
  ];

  if (queries.some(loading)) {
    return <EveryStationSkeleton names={names} />;
  }

  return (
    <div className={OVERVIEW_LAYOUT}>
      <InsightsSection title={t('insights.everyStationView.runs')}>
        <StationsTab {...shared} />
      </InsightsSection>

      <InsightsSection title={t('insights.everyStationView.configChanges')}>
        <ChangesTab {...shared} />
      </InsightsSection>

      <InsightsSection title={t('insights.everyStationView.candidates')}>
        <CandidatesTab {...shared} />
      </InsightsSection>
    </div>
  );
}
