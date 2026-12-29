import type { ComponentType, ReactNode } from 'react';

import { TrailLink } from '@/components/shell/layout/TrailLink';
import { cn } from '@/lib/utils';

type AsideLinkProps = {
  to: string | { search: string };
  // Without one, the row lines up with the title of its list.
  icon?: ComponentType<{ className?: string }>;
  current?: boolean;
  // Whether it leads to something new to the viewer.
  unread?: boolean;
  trailing?: ReactNode;
  children: ReactNode;
};

/** A row in the panel of an agent. */
export function AsideLink({
  to,
  icon: Icon,
  current = false,
  unread = false,
  trailing,
  children,
}: AsideLinkProps) {
  return (
    <li>
      <TrailLink
        to={to}
        aria-current={current ? 'page' : undefined}
        className={cn(
          '-mx-2 flex h-7 items-center gap-2 rounded-md px-2 text-muted-foreground text-sm outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10',
          !Icon && 'pl-7.5',
          current && 'bg-accent font-medium text-foreground',
        )}
      >
        {Icon && <Icon className="size-3.5 shrink-0" />}
        <span className="min-w-0 flex-1 truncate">{children}</span>
        {unread && (
          <span
            aria-hidden
            className="size-1.5 shrink-0 rounded-full bg-primary"
          />
        )}
        {trailing !== undefined && (
          <span className="shrink-0 font-normal text-muted-foreground text-xs">
            {trailing}
          </span>
        )}
      </TrailLink>
    </li>
  );
}
