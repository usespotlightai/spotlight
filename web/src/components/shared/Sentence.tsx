import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

export function Sentence({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <p className={cn('text-muted-foreground text-sm leading-7', className)}>
      {children}
    </p>
  );
}
