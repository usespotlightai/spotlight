import { MEMORY_COLUMNS } from '@/components/features/memory/columns';
import { MemoryRowsSkeleton } from '@/components/features/memory/MemoryRowsSkeleton';
import { TeamMemoryTable } from '@/components/features/memory/TeamMemoryTable';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { t } from '@/lib/i18n';
import { TEAM_MEMORY_DETAILS } from '@/lib/memory';

export function TeamMemorySkeleton() {
  return (
    <LoadingStatus
      label={t('memory.teamMemorySkeleton.loadingTheTeamsMemory')}
      className="flex min-h-0 flex-1 flex-col"
    >
      <TeamMemoryTable>
        <MemoryRowsSkeleton
          columns={MEMORY_COLUMNS}
          details={TEAM_MEMORY_DETAILS}
          rows={4}
        />
      </TeamMemoryTable>
    </LoadingStatus>
  );
}
