import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { DecisionStatusIcon } from '@/components/shared/DecisionStatusIcon';
import type { ApprovalStatus } from '@/lib/approval-status';

type DecisionTitleProps = {
  as?: 'h2' | 'h3';
  children: ReactNode;
} & (
  | { icon: LucideIcon; status?: never }
  | { status: ApprovalStatus; icon?: never }
);

export function DecisionTitle({
  as: Heading = 'h3',
  children,
  ...marked
}: DecisionTitleProps) {
  const Icon = marked.icon;

  return (
    <Heading className="flex min-w-0 items-center gap-2 font-medium text-foreground text-sm">
      {marked.status ? (
        <DecisionStatusIcon status={marked.status} />
      ) : (
        Icon && <Icon aria-hidden className="size-3.5 shrink-0" />
      )}
      <span
        title={typeof children === 'string' ? children : undefined}
        className="truncate"
      >
        {children}
      </span>
    </Heading>
  );
}
