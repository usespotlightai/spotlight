import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

type DecisionHeaderProps = {
  title: ReactNode;
  trailing?: ReactNode;
  className?: string;
};

export function DecisionHeader({
  title,
  trailing,
  className,
}: DecisionHeaderProps) {
  return (
    <div
      className={cn(
        'flex min-h-6 items-center justify-between gap-2',
        className,
      )}
    >
      {title}
      {trailing}
    </div>
  );
}
