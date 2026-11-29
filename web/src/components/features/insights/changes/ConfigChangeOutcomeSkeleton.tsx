import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';

const ROWS = 3;

export function ConfigChangeOutcomeSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading the outcome"
      className="flex flex-col gap-2"
    >
      {Array.from({ length: ROWS }, (_, at) => (
        <SkeletonLine key={at} className="w-full text-xs" />
      ))}
    </div>
  );
}
