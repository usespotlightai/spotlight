import { cn } from '@/lib/utils';

type BlockedMarkProps = {
  className?: string;
};

export function BlockedMark({ className }: BlockedMarkProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden
      data-slot="blocked-mark"
      className={cn('size-3.5 shrink-0', className)}
    >
      <circle cx="8" cy="8" r="7" className="fill-destructive" />
      <rect x="4.5" y="7" width="7" height="2" rx="1" className="fill-white" />
    </svg>
  );
}
