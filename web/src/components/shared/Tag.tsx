import type { ReactNode } from 'react';

import { nonEmpty } from '@/lib/non-empty';
import { cn } from '@/lib/utils';

const PADDING = {
  regular: { plain: 'px-2.5 py-1', led: 'py-1 pr-2.5 pl-2' },
  compact: { plain: 'px-1.5 py-0', led: 'py-0 pr-1.5 pl-1' },
} as const;

type TagProps = {
  children: ReactNode;
  lead?: ReactNode;
  size?: keyof typeof PADDING;
  title?: string;
  href?: string;
  className?: string;
};

export function Tag({
  children,
  lead,
  size = 'regular',
  title,
  href,
  className,
}: TagProps) {
  const padding = PADDING[size];
  const led = Boolean(lead);
  const classes = cn(
    'flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-card font-medium text-muted-foreground text-xs tabular-nums',
    led ? padding.led : padding.plain,
    nonEmpty(href) &&
      'outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
    className,
  );

  return nonEmpty(href) ? (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      data-slot="tag"
      title={title}
      className={classes}
    >
      {lead}
      {children}
    </a>
  ) : (
    <span data-slot="tag" title={title} className={classes}>
      {lead}
      {children}
    </span>
  );
}
