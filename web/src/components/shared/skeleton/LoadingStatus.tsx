import type { ReactNode } from 'react';

type LoadingStatusProps = {
  label: string;
  slot?: string;
  className?: string;
  children: ReactNode;
};

export function LoadingStatus({
  label,
  slot,
  className,
  children,
}: LoadingStatusProps) {
  return (
    <div
      role="status"
      aria-label={label}
      data-slot={slot}
      className={className}
    >
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}
