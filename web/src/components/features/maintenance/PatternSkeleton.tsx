import { FactRow } from '@/components/shared/FactRow';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';

export function PatternSkeleton({ titled }: { titled: boolean }) {
  return (
    <LoadingStatus label="Loading the pattern" className="flex flex-col gap-6">
      {titled && <SkeletonLine className="w-72 text-base leading-6" />}
      <div>
        {['w-40', 'w-28', 'w-24'].map((width) => (
          <FactRow key={width} wide>
            <SkeletonLine className="w-16 text-sm leading-6" />
            <SkeletonLine className={`${width} text-sm leading-6`} />
          </FactRow>
        ))}
      </div>
      <SkeletonLine className="w-24 font-medium text-sm leading-5" />
    </LoadingStatus>
  );
}
