import type { ReactNode } from 'react';

import { CrumbHeadingContext } from '@/components/shell/layout/crumb-heading';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type PageHeaderProps = {
  title?: ReactNode;
  trailing?: ReactNode;
  actions?: ReactNode;
  bordered?: boolean;
  heading?: boolean;
  /** Names the trail where a page shows two, so each landmark is unique. */
  trailLabel?: string;
};

export function PageHeader({
  title,
  trailing,
  actions,
  bordered = true,
  heading = true,
  trailLabel = t('shell.pageHeader.breadcrumb'),
}: PageHeaderProps) {
  // A plain title is the H1. A trail is navigation, and its current crumb is
  // the H1 (see Breadcrumbs), so the H1 names the page and not the trail.
  const named = heading && typeof title === 'string';
  const Title = named ? 'h1' : 'nav';

  return (
    <header
      className={cn(
        'flex h-12 shrink-0 items-center gap-2 px-3 @md/pane:gap-3 @md/pane:px-4',
        bordered && 'border-b-[0.5px] border-border',
      )}
    >
      {Boolean(title) && (
        <Title
          aria-label={named ? undefined : trailLabel}
          className="-mx-1.5 flex min-w-0 items-center gap-1.5 overflow-hidden px-1.5 font-medium text-foreground text-sm"
        >
          <CrumbHeadingContext value={heading}>{title}</CrumbHeadingContext>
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
