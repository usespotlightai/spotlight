import type { ReactNode } from 'react';

import { timeOf } from '@/lib/day';
import { cn } from '@/lib/utils';

type MessageHeaderProps = {
  avatar: ReactNode;
  name: string;
  at: string;
  className?: string;
};

/** Says who wrote a message, and when. */
export function MessageHeader({
  avatar,
  name,
  at,
  className,
}: MessageHeaderProps) {
  return (
    <header
      className={cn('flex h-6 min-w-0 items-center gap-2 text-xs', className)}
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
