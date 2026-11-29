import { FactRow } from '@/components/shared/FactRow';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';

export function PatternSkeleton({ titled }: { titled: boolean }) {
  return (
    <div
      role="status"
      aria-label="Loading the pattern"
      className="flex flex-col gap-6"
    >
      {titled && <SkeletonLine className="w-80 text-xl leading-7" />}
      <div>
        {['w-40', 'w-28', 'w-24'].map((width) => (
          <FactRow key={width} wide>
            <SkeletonLine className="w-16 text-sm leading-6" />
            <SkeletonLine className={`${width} text-sm leading-6`} />
          </FactRow>
        ))}
      </div>
      <SkeletonLine className="w-24 font-medium text-sm leading-5" />
    </div>
  );
}
