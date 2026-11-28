import { DecisionCard } from '@/components/shared/DecisionCard';
import { DecisionHeader } from '@/components/shared/DecisionHeader';
import { FactRow } from '@/components/shared/FactRow';
import { DecisionTitleSkeleton } from '@/components/shared/skeleton/DecisionTitleSkeleton';
import { PillSkeleton } from '@/components/shared/skeleton/PillSkeleton';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';

export function PatternCardSkeleton({ title }: { title: string }) {
  return (
    <DecisionCard>
      <DecisionHeader title={<DecisionTitleSkeleton className={title} />} />
      <div>
        {['w-40', 'w-28', 'w-24'].map((width) => (
          <FactRow key={width}>
            <SkeletonLine className="w-16 text-sm leading-6" />
            <SkeletonLine className={`${width} text-sm leading-6`} />
          </FactRow>
        ))}
      </div>
      <div className="flex justify-end gap-1">
        <PillSkeleton className="w-18" />
        <PillSkeleton className="w-24" />
      </div>
    </DecisionCard>
  );
}
