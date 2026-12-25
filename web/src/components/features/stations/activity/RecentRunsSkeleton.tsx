import { TabSection } from '@/components/features/stations/TabSection';
import { NestedTableSkeleton } from '@/components/shared/nested-table/NestedTableSkeleton';
import { SectionLinkSkeleton } from '@/components/shared/skeleton/SectionLinkSkeleton';
import { t } from '@/lib/i18n';
import { RECENT_RUN_HEADINGS, RECENT_RUNS_TITLE } from '@/lib/station-insights';

export function RecentRunsSkeleton() {
  return (
    <TabSection
      title={RECENT_RUNS_TITLE}
      action={
        <SectionLinkSkeleton>
          {t('stations.recentRunsSkeleton.allRuns')}
        </SectionLinkSkeleton>
      }
    >
      <div className="-mx-2">
        <NestedTableSkeleton
          label={t('stations.recentRunsSkeleton.loadingTheStationsRuns')}
          headings={RECENT_RUN_HEADINGS}
          rows={5}
        />
      </div>
    </TabSection>
  );
}
