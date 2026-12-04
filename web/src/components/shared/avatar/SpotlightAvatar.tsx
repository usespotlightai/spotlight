import { Logo } from '@/components/shared/icons';
import { cn } from '@/lib/utils';

export function SpotlightAvatar({ className }: { className?: string }) {
  return (
    <span
      role="img"
      aria-label="Spotlight"
      className={cn(
        'flex size-5 shrink-0 items-center justify-center rounded border border-border bg-card text-foreground',
        className,
      )}
    >
      <Logo className="size-2.5" aria-hidden />
    </span>
  );
}
