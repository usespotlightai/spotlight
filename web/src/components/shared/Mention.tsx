import type { ReactNode } from 'react';

import { TrailLink } from '@/components/shell/layout/TrailLink';
import { cn } from '@/lib/utils';

const TONES = {
  entity: 'bg-muted text-foreground dark:bg-white/10',
  value:
    'bg-emerald-500/10 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400',
} as const;

const LINKED =
  'rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring [&>[data-slot=mention]]:transition-colors [&>[data-slot=mention]]:hover:bg-accent';

type MentionProps = {
  children: ReactNode;
  tone?: keyof typeof TONES;
  lead?: ReactNode;
  id?: string;
  title?: string;
  to?: string;
  href?: string;
  focusNext?: boolean;
  className?: string;
};

export function Mention({
  children,
  tone = 'entity',
  lead,
  id,
  title,
  to,
  href,
  focusNext = false,
  className,
}: MentionProps) {
  const chip = (
    <span
      id={id}
      data-slot="mention"
      title={title}
      className={cn(
        'box-decoration-clone rounded-full px-2 py-0.5 font-medium [overflow-wrap:anywhere]',
        TONES[tone],
        lead !== undefined && 'pl-1.5',
        className,
      )}
    >
      {lead !== undefined && (
        <span className="mr-1.5 inline-flex align-[-0.2em]">{lead}</span>
      )}
      {children}
    </span>
  );

  if (to !== undefined) {
    return (
      <TrailLink
        to={to}
        data-focus-next={focusNext || undefined}
        className={LINKED}
      >
        {chip}
      </TrailLink>
    );
  }

  if (href !== undefined) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        data-focus-next={focusNext || undefined}
        className={LINKED}
      >
        {chip}
      </a>
    );
  }

  return chip;
}
