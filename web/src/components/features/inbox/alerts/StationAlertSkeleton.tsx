import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { PillSkeleton } from '@/components/shared/skeleton/PillSkeleton';
import { Skeleton } from '@/components/shared/skeleton/Skeleton';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { t } from '@/lib/i18n';

export function StationAlertSkeleton({ standalone }: { standalone: boolean }) {
  return (
    <LoadingStatus
      label={t('inbox.stationAlertSkeleton.loadingTheAlert')}
      className="flex flex-col gap-5"
    >
      <div className="flex flex-col gap-3">
        {standalone && <SkeletonLine className="mx-auto w-24 text-xs" />}
        <SkeletonLine className="w-64 max-w-full text-base" />
      </div>
      <div className="flex flex-col gap-2">
        <SkeletonLine className="w-72 max-w-full text-sm leading-6" />
        <SkeletonLine className="w-80 max-w-full text-sm leading-6" />
        <SkeletonLine className="w-64 max-w-full text-sm leading-6" />
      </div>
      <div className="flex flex-col gap-2">
        <SkeletonLine className="w-24 text-sm" />
        <Skeleton className="h-24 w-full" />
      </div>
      <div className="flex gap-2">
        <PillSkeleton className="w-32" />
        <PillSkeleton className="w-32" />
      </div>
    </LoadingStatus>
  );
}
