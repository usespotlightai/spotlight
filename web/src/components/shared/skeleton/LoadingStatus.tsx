import type { ReactNode } from 'react';

type LoadingStatusProps = {
  /** What screen readers say while the skeleton shows: "Loading the tokens". */
  label: string;
  slot?: string;
  className?: string;
  children: ReactNode;
};

/**
 * Wraps a skeleton. The skeleton itself is hidden from screen readers, so the
 * status is named for what is loading and also says it in text, and
 * `aria-busy` marks the region as not ready yet.
 */
export function LoadingStatus({
  label,
  slot,
  className,
  children,
}: LoadingStatusProps) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      data-slot={slot}
      className={className}
    >
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}
