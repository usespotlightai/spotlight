import { type ComponentType, type ReactNode, useId } from 'react';

import { cn } from '@/lib/utils';

type PaneSectionProps = {
  title: string;
  icon?: ComponentType<{ className?: string }>;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
};

export function PaneSection({
  title,
  icon: Icon,
  action,
  className,
  children,
}: PaneSectionProps) {
  const titleId = useId();

  return (
    <section
      aria-labelledby={titleId}
      className={cn('group/section flex flex-col gap-2', className)}
    >
      <div className="flex h-5 items-center justify-between gap-2">
        <h3
          id={titleId}
          className="flex items-center gap-2 font-medium text-muted-foreground text-xs"
        >
          {Icon && <Icon aria-hidden className="size-3.5 shrink-0" />}
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}
