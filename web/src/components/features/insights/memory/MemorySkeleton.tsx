import { InsightsCardSkeleton } from '@/components/features/insights/InsightsCardSkeleton';
import { InsightsTilesSkeleton } from '@/components/features/insights/InsightsTilesSkeleton';
import { OVERVIEW_LAYOUT } from '@/components/features/insights/overview-layout';
import { FORGOTTEN_MEMORY_COLUMNS } from '@/components/features/memory/columns';
import { MemoryList } from '@/components/features/memory/MemoryList';
import { MemoryRowsSkeleton } from '@/components/features/memory/MemoryRowsSkeleton';
import { NestedTableSkeleton } from '@/components/shared/nested-table/NestedTableSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { t } from '@/lib/i18n';
import {
  FORGOTTEN_DETAILS,
  FORGOTTEN_NOTE,
  MEMORY_COMPARISON_HEADINGS,
  MEMORY_COMPARISON_NOTE,
  MEMORY_COMPARISON_TITLE,
  STANDING_DETAIL,
} from '@/lib/insights-memory';
import type { TileBones } from '@/lib/insights-tiles';

const TILES: readonly TileBones[] = [
  {
    label: t('insights.memorySkeleton.standingMemories'),
    detail: STANDING_DETAIL,
  },
  { label: t('insights.memorySkeleton.briefed'), detail: true },
  { label: t('insights.memorySkeleton.recalled'), detail: true },
  { label: t('insights.memorySkeleton.solvedWithMemories'), detail: true },
];

export function MemorySkeleton() {
  return (
    <LoadingStatus
      label={t('insights.memorySkeleton.loadingTheMemory')}
      className={OVERVIEW_LAYOUT}
    >
      <InsightsTilesSkeleton
        label={t('insights.memorySkeleton.memoryUse')}
        tiles={TILES}
      />

      <InsightsCardSkeleton
        flat
        tableOnly
        title={MEMORY_COMPARISON_TITLE}
        description={MEMORY_COMPARISON_NOTE}
      >
        <NestedTableSkeleton
          label={t('insights.memorySkeleton.loadingRunsWithMemoriesAnd')}
          headings={MEMORY_COMPARISON_HEADINGS}
          rows={7}
          rowClassName="py-2"
        />
      </InsightsCardSkeleton>

      <InsightsCardSkeleton
        flat
        tableOnly
        title={t('insights.memorySkeleton.forgotten')}
        description={FORGOTTEN_NOTE}
      >
        <MemoryList
          label={t('insights.memorySkeleton.loadingTheMemoriesForgotten')}
          columns={FORGOTTEN_MEMORY_COLUMNS}
          details={FORGOTTEN_DETAILS}
        >
          <MemoryRowsSkeleton
            columns={FORGOTTEN_MEMORY_COLUMNS}
            details={FORGOTTEN_DETAILS}
            rows={1}
          />
        </MemoryList>
      </InsightsCardSkeleton>
    </LoadingStatus>
  );
}
