import { HostRowSkeleton } from '@/components/features/runners/HostRowSkeleton';
import { HostTable } from '@/components/features/runners/HostTable';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';

export function RunnerListSkeleton() {
  return (
    <HostTable>
      <LoadingStatus label="Loading the hosts">
        <ul>
          <HostRowSkeleton />
        </ul>
      </LoadingStatus>
    </HostTable>
  );
}
