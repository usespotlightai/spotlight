import { AgentConfigFilters } from '@/components/features/insights/changes/AgentConfigFilters';
import { AGENT_CONFIG_SCATTER_HEIGHT } from '@/components/features/insights/changes/AgentConfigScatter';
import { InsightsCardSkeleton } from '@/components/features/insights/InsightsCardSkeleton';
import { NestedTableSkeleton } from '@/components/shared/nested-table/NestedTableSkeleton';
import { ChartSkeleton } from '@/components/shared/skeleton/ChartSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { t } from '@/lib/i18n';
import type { StationNames } from '@/lib/insights';
import {
  CHANGE_HEADINGS,
  CHANGES_NOTE,
  DEFAULT_OUTCOME,
  EVERY_AGENT_CONFIG,
  outcomeLabel,
} from '@/lib/insights-changes';
import { ignore } from '@/lib/utils';

export function ChangesSkeleton({ names }: { names: StationNames }) {
  return (
    <LoadingStatus
      label={t('insights.changesSkeleton.loadingTheChanges')}
      className="flex flex-col gap-10"
    >
      <InsightsCardSkeleton
        flat
        title={t('insights.changesSkeleton.changesThisPeriod')}
        description={CHANGES_NOTE}
      >
        <NestedTableSkeleton
          label={t('insights.changesSkeleton.loadingTheConfigChanges')}
          headings={CHANGE_HEADINGS}
          rows={4}
          trailing
          rowClassName="py-2"
        />
      </InsightsCardSkeleton>

      <InsightsCardSkeleton
        flat
        switchable
        title={t('insights.changesSkeleton.harnessModelEffortAndProfile')}
        description={t('insights.changesSkeleton.measureAgainstCostPerRun', {
          measure: outcomeLabel(DEFAULT_OUTCOME),
        })}
        actions={
          <div inert>
            <AgentConfigFilters
              narrowed={EVERY_AGENT_CONFIG}
              measure={DEFAULT_OUTCOME}
              names={names}
              sizes={[]}
              onNarrow={ignore}
              onMeasure={ignore}
            />
          </div>
        }
      >
        <figure className="flex flex-col gap-1">
          <ChartSkeleton height={AGENT_CONFIG_SCATTER_HEIGHT} />
          <SkeletonLine className="ml-14 h-5 w-64" />
        </figure>
      </InsightsCardSkeleton>
    </LoadingStatus>
  );
}
