import { DecisionCardSkeleton } from '@/components/shared/skeleton/DecisionCardSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';

export function RunProposedTasksSkeleton() {
  return (
    <LoadingStatus
      label="Loading the tasks this run proposed"
      className="flex flex-col gap-3"
    >
      <SkeletonLine className="w-56 py-0.5 text-xs" />

      <DecisionCardSkeleton
        title="w-36"
        sentence={['w-80 max-w-full']}
        buttons={['w-18', 'w-24']}
      />
    </LoadingStatus>
  );
}
