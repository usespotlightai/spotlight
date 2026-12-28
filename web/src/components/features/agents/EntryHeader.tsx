import type { ReactNode } from 'react';

import { timeOf } from '@/lib/team-agent';
import { cn } from '@/lib/utils';

type EntryHeaderProps = {
  avatar: ReactNode;
  name: string;
  at: string;
  // People are on the right, agents on the left.
  side?: 'left' | 'right';
};

/** Says who wrote an entry, a person or an agent, and when. */
export function EntryHeader({
  avatar,
  name,
  at,
  side = 'left',
}: EntryHeaderProps) {
  return (
    <header
      className={cn(
        '-mb-1.5 flex h-6 min-w-0 items-center gap-2 text-xs',
        side === 'right' && 'justify-end',
      )}
    >
      {avatar}
      <span className="min-w-0 truncate font-medium text-foreground text-sm">
        {name}
      </span>
      <time dateTime={at} className="shrink-0 text-muted-foreground">
        {timeOf(at)}
      </time>
    </header>
  );
}
