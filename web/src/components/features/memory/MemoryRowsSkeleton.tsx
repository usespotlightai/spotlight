import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import type { MemoryDetailHeading } from '@/lib/memory';
import { cn } from '@/lib/utils';

const WIDE = 'hidden @4xl/pane:flex';

const BODY_WIDTHS = ['w-3/5', 'w-2/5', 'w-4/5', 'w-1/2'] as const;

type MemoryRowsSkeletonProps = {
  columns: string;
  details: readonly MemoryDetailHeading[];
  rows: number;
};

export function MemoryRowsSkeleton({
  columns,
  details,
  rows,
}: MemoryRowsSkeletonProps) {
  return BODY_WIDTHS.slice(0, rows).map((width) => (
    <li
      key={width}
      className={cn(
        'grid min-h-9 items-center gap-1 rounded-md px-3 py-2 text-sm @md/pane:h-9 @md/pane:gap-3 @md/pane:py-0',
        columns,
      )}
    >
      <SkeletonLine className={width} />
      <SkeletonLine className="w-24 text-xs @md/pane:text-sm" />
      {details.map((detail) => (
        <SkeletonLine
          key={detail.label}
          className={cn(
            'text-sm',
            detail.numeric === true ? 'ml-auto w-6' : 'w-24',
            WIDE,
          )}
        />
      ))}
    </li>
  ));
}
