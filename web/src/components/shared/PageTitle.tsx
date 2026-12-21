import type { ReactNode } from 'react';

import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';

type PageTitleProps = {
  lead?: ReactNode;
  children: ReactNode;
};

const TITLE =
  'flex min-w-0 items-center gap-2.5 font-medium text-foreground text-xl leading-7';

export function PageTitle({ lead, children }: PageTitleProps) {
  return (
    <h1 className={TITLE}>
      {lead}
      <span
        title={typeof children === 'string' ? children : undefined}
        className="truncate @max-xl/pane:line-clamp-2 @max-xl/pane:whitespace-normal @max-xl/pane:break-words"
      >
        {children}
      </span>
    </h1>
  );
}

export function PageTitleSkeleton() {
  return (
    <div className={TITLE}>
      <SkeletonLine className="w-40" />
    </div>
  );
}
