import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { PillSkeleton } from '@/components/shared/skeleton/PillSkeleton';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { t } from '@/lib/i18n';

const ROWS = 6;

export function BeforeAfterSkeleton() {
  return (
    <LoadingStatus
      label={t('insights.beforeAfterSkeleton.loadingTheChange')}
      className="flex flex-col gap-3"
    >
      <div className="flex flex-col gap-1">
        <SkeletonLine className="w-24 text-xs" />
        <SkeletonLine className="w-56 text-xs" />
      </div>
      <div className="flex flex-col gap-2">
        {Array.from({ length: ROWS }, (_, at) => (
          <SkeletonLine key={at} className="w-full text-xs" />
        ))}
      </div>
      <div className="flex gap-2">
        <PillSkeleton className="w-28" />
        <PillSkeleton className="w-36" />
      </div>
    </LoadingStatus>
  );
}
