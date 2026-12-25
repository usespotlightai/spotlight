import { CandidatesSkeleton } from '@/components/features/insights/candidates/CandidatesSkeleton';
import { ChangesSkeleton } from '@/components/features/insights/changes/ChangesSkeleton';
import { InsightsSection } from '@/components/features/insights/InsightsSection';
import { OVERVIEW_LAYOUT } from '@/components/features/insights/overview-layout';
import { StationsSkeleton } from '@/components/features/insights/StationsSkeleton';
import { t } from '@/lib/i18n';
import { type StationNames, workStationCount } from '@/lib/insights';

export function EveryStationSkeleton({ names }: { names: StationNames }) {
  return (
    <div className={OVERVIEW_LAYOUT}>
      <InsightsSection title={t('insights.everyStationSkeleton.runs')}>
        <StationsSkeleton stations={workStationCount(names)} />
      </InsightsSection>

      <InsightsSection title={t('insights.everyStationSkeleton.configChanges')}>
        <ChangesSkeleton names={names} />
      </InsightsSection>

      <InsightsSection title={t('insights.everyStationSkeleton.candidates')}>
        <CandidatesSkeleton />
      </InsightsSection>
    </div>
  );
}
