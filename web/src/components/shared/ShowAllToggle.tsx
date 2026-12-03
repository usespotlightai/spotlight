import { Button } from '@/components/ui/button';

type ShowAllToggleProps = {
  all: boolean;
  count: number;
  onToggle: () => void;
};

export function ShowAllToggle({ all, count, onToggle }: ShowAllToggleProps) {
  return (
    <Button
      variant="ghost"
      aria-expanded={all}
      className="-ml-2.5 self-start text-muted-foreground"
      onClick={onToggle}
    >
      {all ? 'Show fewer' : `Show all ${count}`}
    </Button>
  );
}
