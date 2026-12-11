import { InsightsCardSkeleton } from '@/components/features/insights/InsightsCardSkeleton';
import { InsightsTilesSkeleton } from '@/components/features/insights/InsightsTilesSkeleton';
import { OVERVIEW_LAYOUT } from '@/components/features/insights/overview-layout';
import { FORGOTTEN_MEMORY_COLUMNS } from '@/components/features/memory/columns';
import { MemoryList } from '@/components/features/memory/MemoryList';
import { MemoryRowsSkeleton } from '@/components/features/memory/MemoryRowsSkeleton';
import { NestedTableSkeleton } from '@/components/shared/nested-table/NestedTableSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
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
  { label: 'Standing memories', detail: STANDING_DETAIL },
  { label: 'Briefed', detail: true },
  { label: 'Recalled', detail: true },
  { label: 'Solved with memories', detail: true },
];

export function MemorySkeleton() {
  return (
    <LoadingStatus label="Loading the memory" className={OVERVIEW_LAYOUT}>
      <InsightsTilesSkeleton label="Memory use" tiles={TILES} />

      <InsightsCardSkeleton
        flat
        tableOnly
        title={MEMORY_COMPARISON_TITLE}
        description={MEMORY_COMPARISON_NOTE}
      >
        <NestedTableSkeleton
          label="Loading runs with memories and without"
          headings={MEMORY_COMPARISON_HEADINGS}
          rows={7}
          rowClassName="py-2"
        />
      </InsightsCardSkeleton>

      <InsightsCardSkeleton
        flat
        tableOnly
        title="Forgotten"
        description={FORGOTTEN_NOTE}
      >
        <MemoryList
          label="Loading the memories forgotten"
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
