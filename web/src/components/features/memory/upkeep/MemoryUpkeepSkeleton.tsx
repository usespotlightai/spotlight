import { DecisionCardSkeleton } from '@/components/shared/skeleton/DecisionCardSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';

export function MemoryUpkeepSkeleton() {
  return (
    <LoadingStatus
      label="Loading the proposed memory changes"
      className="flex flex-col gap-3"
    >
      <SkeletonLine className="w-72 py-0.5 text-sm" />

      {['w-40', 'w-52'].map((title) => (
        <DecisionCardSkeleton
          key={title}
          title={title}
          sentence={['w-80 max-w-full']}
          block
          buttons={['w-18', 'w-20']}
        />
      ))}
    </LoadingStatus>
  );
}
