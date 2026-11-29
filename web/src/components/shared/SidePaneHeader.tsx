import { type LucideIcon, X } from 'lucide-react';

type SidePaneHeaderProps = {
  icon: LucideIcon;
  title: string;
  closeLabel: string;
  onClose: () => void;
};

export function SidePaneHeader({
  icon: Icon,
  title,
  closeLabel,
  onClose,
}: SidePaneHeaderProps) {
  return (
    <div className="flex items-center gap-1.5 px-4 py-2 text-xs">
      <Icon aria-hidden className="size-3.5 text-muted-foreground" />
      <h2 className="min-w-0 flex-1 truncate font-medium text-foreground">
        {title}
      </h2>
      <button
        type="button"
        onClick={onClose}
        aria-label={closeLabel}
        className="relative flex size-5 shrink-0 pointer-coarse:after:absolute pointer-coarse:after:-inset-2 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}
