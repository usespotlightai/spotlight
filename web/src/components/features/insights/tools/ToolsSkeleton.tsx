import { InsightsSection } from '@/components/features/insights/InsightsSection';
import { NestedTableSkeleton } from '@/components/shared/nested-table/NestedTableSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { t } from '@/lib/i18n';
import {
  MIN_READ_SHARE,
  SERVER_HEADINGS,
  SERVERS_NOTE,
  SKILLS_NOTE,
  skillHeadings,
} from '@/lib/insights-tools';

export function ToolsSkeleton() {
  return (
    <LoadingStatus
      label={t('insights.toolsSkeleton.loading')}
      className="contents"
    >
      <InsightsSection
        title={t('insights.toolsSkeleton.skills')}
        tooltip={SKILLS_NOTE}
      >
        <NestedTableSkeleton
          label={t('insights.toolsSkeleton.skillsLoading')}
          headings={skillHeadings(null, MIN_READ_SHARE)}
          rows={6}
          rowClassName="py-2"
        />
      </InsightsSection>

      <InsightsSection
        title={t('insights.toolsSkeleton.mcpServers')}
        tooltip={SERVERS_NOTE}
      >
        <NestedTableSkeleton
          label={t('insights.toolsSkeleton.mcpServersLoading')}
          headings={SERVER_HEADINGS}
          rows={3}
          rowClassName="py-2"
        />
      </InsightsSection>
    </LoadingStatus>
  );
}
