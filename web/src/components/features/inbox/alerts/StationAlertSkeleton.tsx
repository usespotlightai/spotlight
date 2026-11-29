import { DecisionCardSkeleton } from '@/components/shared/skeleton/DecisionCardSkeleton';
import { Skeleton } from '@/components/shared/skeleton/Skeleton';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';

export function StationAlertSkeleton() {
  return (
    <DecisionCardSkeleton
      role="status"
      aria-label="Loading the alert"
      title="w-56"
      sentence={['w-full', 'w-2/3']}
      buttons={['w-28', 'w-32', 'w-36']}
    >
      <div className="flex flex-col gap-2">
        <Skeleton className="h-40 w-full" />
        <SkeletonLine className="w-48 text-xs" />
      </div>
    </DecisionCardSkeleton>
  );
}
