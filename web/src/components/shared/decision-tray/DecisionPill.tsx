import { Button } from '@/components/ui/button';

type DecisionPillProps = {
  label: string;
  current: boolean;
  onShow: () => void;
};

export function DecisionPill({ label, current, onShow }: DecisionPillProps) {
  return (
    <Button
      data-slot="decision-pill"
      data-current={current || undefined}
      variant="outline"
      aria-label={`Show ${label}`}
      className="max-w-64 gap-2"
      onClick={onShow}
    >
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />
      <span data-pill-label className="truncate">
        {label}
      </span>
    </Button>
  );
}
