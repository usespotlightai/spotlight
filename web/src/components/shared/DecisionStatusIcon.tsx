import { TerminalSpinner } from '@/components/shared/TerminalSpinner';
import type { ApprovalStatus } from '@/lib/approval-status';
import { cn } from '@/lib/utils';

type DecisionStatusIconProps = {
  status: ApprovalStatus;
  className?: string;
};

const MARKS = {
  approved: 'M4.75 7.25 6.25 8.75 9.25 5.5',
  dismissed: 'M5 5l4 4M9 5 5 9',
} as const;

export function DecisionStatusIcon({
  status,
  className,
}: DecisionStatusIconProps) {
  if (status === 'working') {
    return <TerminalSpinner className={className} />;
  }

  return (
    <svg
      aria-hidden
      data-slot="decision-status"
      data-status={status}
      viewBox="0 0 14 14"
      className={cn(
        'size-3.5 shrink-0',
        status === 'pending' && 'text-primary',
        status === 'approved' && 'text-muted-foreground',
        status === 'dismissed' && 'text-faint',
        className,
      )}
    >
      {status === 'pending' ? (
        <circle
          cx="7"
          cy="7"
          r="5.75"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        />
      ) : (
        <>
          <circle cx="7" cy="7" r="6.5" fill="currentColor" />
          <path
            d={MARKS[status]}
            fill="none"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="stroke-card"
          />
        </>
      )}
    </svg>
  );
}
