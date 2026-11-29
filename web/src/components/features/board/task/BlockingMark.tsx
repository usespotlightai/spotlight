import { cn } from '@/lib/utils';

type BlockingMarkProps = {
  className?: string;
};

export function BlockingMark({ className }: BlockingMarkProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden
      data-slot="blocking-mark"
      className={cn('size-3.5 shrink-0', className)}
    >
      <path
        d="M9 14.25H4.75a3 3 0 0 1-3-3v-6.5a3 3 0 0 1 3-3h6.5a3 3 0 0 1 3 3V9"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <circle cx="12.5" cy="12.5" r="3.5" className="fill-destructive" />
      <rect
        x="10.75"
        y="11.85"
        width="3.5"
        height="1.3"
        rx="0.65"
        className="fill-white"
      />
    </svg>
  );
}
