import type { ReactNode } from 'react';

import { nonEmpty } from '@/lib/non-empty';
import { cn } from '@/lib/utils';

export function AuthoredText({
  label,
  children,
}: {
  label?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn('flex min-w-0 flex-col gap-2', nonEmpty(label) && 'pt-2')}
    >
      {nonEmpty(label) && (
        <p className="text-muted-foreground text-sm leading-5">{label}</p>
      )}
      <div
        data-slot="authored-text"
        className="min-w-0 rounded-lg bg-background/60 px-5 py-4"
      >
        {children}
      </div>
    </div>
  );
}
