import { Logo } from '@/components/shared/icons';

export function SpotlightAvatar() {
  return (
    <span
      aria-hidden
      className="flex size-5 shrink-0 items-center justify-center rounded border border-border bg-card text-foreground"
    >
      <Logo className="size-2.5" />
    </span>
  );
}
