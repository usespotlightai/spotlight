import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';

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
      {all
        ? t('shared.showAllToggle.showFewer')
        : t('shared.showAllToggle.showAllTotal', { total: count })}
    </Button>
  );
}
