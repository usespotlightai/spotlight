import type { ReactNode } from 'react';

import { DecisionCard } from '@/components/shared/DecisionCard';
import { DecisionHeader } from '@/components/shared/DecisionHeader';
import { DecisionTitleSkeleton } from '@/components/shared/skeleton/DecisionTitleSkeleton';
import { PillSkeleton } from '@/components/shared/skeleton/PillSkeleton';
import { Skeleton } from '@/components/shared/skeleton/Skeleton';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';

type DecisionCardSkeletonProps = {
  title: string;
  sentence: readonly string[];
  block?: boolean;
  buttons: readonly string[];
  children?: ReactNode;
  role?: string;
  'aria-label'?: string;
};

export function DecisionCardSkeleton({
  title,
  sentence,
  block = false,
  buttons,
  children,
  ...props
}: DecisionCardSkeletonProps) {
  return (
    <DecisionCard {...props}>
      <DecisionHeader title={<DecisionTitleSkeleton className={title} />} />
      <div className="flex flex-col">
        {sentence.map((width) => (
          <SkeletonLine key={width} className={`${width} text-sm leading-7`} />
        ))}
      </div>
      {block && <Skeleton className="h-14 w-full rounded-md" />}
      {children}
      <div className="flex justify-end gap-1 pt-1">
        {buttons.map((width) => (
          <PillSkeleton key={width} className={width} />
        ))}
      </div>
    </DecisionCard>
  );
}
