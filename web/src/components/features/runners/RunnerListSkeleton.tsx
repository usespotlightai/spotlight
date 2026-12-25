import { HostRowSkeleton } from '@/components/features/runners/HostRowSkeleton';
import { HostTable } from '@/components/features/runners/HostTable';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { t } from '@/lib/i18n';

export function RunnerListSkeleton() {
  return (
    <HostTable>
      <LoadingStatus label={t('runners.runnerListSkeleton.loadingTheHosts')}>
        <ul>
          <HostRowSkeleton />
        </ul>
      </LoadingStatus>
    </HostTable>
  );
}
