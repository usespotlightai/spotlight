import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

type PageHeaderProps = {
  title?: ReactNode;
  trailing?: ReactNode;
  actions?: ReactNode;
  bordered?: boolean;
  heading?: boolean;
};

export function PageHeader({
  title,
  trailing,
  actions,
  bordered = true,
  heading = true,
}: PageHeaderProps) {
  const Title = heading ? 'h1' : 'nav';

  return (
    <header
      className={cn(
        'flex h-12 shrink-0 items-center gap-2 px-3 @md/pane:gap-3 @md/pane:px-4',
        bordered && 'border-b-[0.5px] border-border',
      )}
    >
      {Boolean(title) && (
        <Title
          aria-label={heading ? undefined : 'Breadcrumb'}
          className="-mx-1.5 flex min-w-0 items-center gap-1.5 overflow-hidden px-1.5 font-medium text-foreground text-sm"
        >
          {title}
        </Title>
      )}
      {trailing}
      {Boolean(actions) && (
        <div className="ml-auto flex items-center justify-end gap-2">
          {actions}
        </div>
      )}
    </header>
  );
}
