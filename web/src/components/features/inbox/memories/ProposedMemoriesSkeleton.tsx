import { DecisionCardSkeleton } from '@/components/shared/skeleton/DecisionCardSkeleton';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';

export function ProposedMemoriesSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading the memories this run proposed"
      className="flex flex-col gap-3"
    >
      <SkeletonLine className="w-64 py-0.5 text-xs" />

      <DecisionCardSkeleton
        title="w-32"
        sentence={['w-96 max-w-full']}
        block
        buttons={['w-18', 'w-20']}
      />
    </div>
  );
}
