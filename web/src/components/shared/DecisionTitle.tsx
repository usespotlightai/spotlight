import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { DecisionStatusIcon } from '@/components/shared/DecisionStatusIcon';
import type { ApprovalStatus } from '@/lib/approval-status';
import { cn } from '@/lib/utils';

type DecisionTitleProps = {
  as?: 'h2' | 'h3';
  wraps?: boolean;
  children: ReactNode;
} & (
  | { icon: LucideIcon; status?: never }
  | { status: ApprovalStatus; icon?: never }
);

export function DecisionTitle({
  as: Heading = 'h3',
  wraps = false,
  children,
  ...marked
}: DecisionTitleProps) {
  const Icon = marked.icon;

  return (
    <Heading
      className={cn(
        'flex min-w-0 gap-2 font-medium text-foreground text-sm',
        wraps ? 'items-start py-0.5' : 'items-center',
      )}
    >
      {marked.status ? (
        <DecisionStatusIcon
          status={marked.status}
          className={wraps ? 'mt-[3px]' : undefined}
        />
      ) : (
        Icon && (
          <Icon
            aria-hidden
            className={cn('size-3.5 shrink-0', wraps && 'mt-[3px]')}
          />
        )
      )}
      <span
        title={!wraps && typeof children === 'string' ? children : undefined}
        className={wraps ? 'min-w-0 [overflow-wrap:anywhere]' : 'truncate'}
      >
        {children}
      </span>
    </Heading>
  );
}
