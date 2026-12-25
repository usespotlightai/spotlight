import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { t } from '@/lib/i18n';

export function RunMemoriesDetailSkeleton() {
  return (
    <LoadingStatus
      label={t('runs.runMemoriesDetailSkeleton.loadingTheRunsMemories')}
      className="flex flex-col gap-2 text-xs leading-5"
    >
      <SkeletonLine className="w-1/4" />
      <SkeletonLine className="w-3/4" />
      <SkeletonLine className="w-2/3" />
    </LoadingStatus>
  );
}
