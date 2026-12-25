import { ExpandChevron } from '@/components/shared/ExpandChevron';
import { t } from '@/lib/i18n';

type FoldToggleProps = {
  folded: boolean;
  what: string;
  onToggle: () => void;
};

export function FoldToggle({ folded, what, onToggle }: FoldToggleProps) {
  return (
    <button
      type="button"
      aria-expanded={!folded}
      aria-label={
        folded
          ? t('shared.foldToggle.showWhat', { what })
          : t('shared.foldToggle.hideWhat', { what })
      }
      onClick={onToggle}
      className="flex size-6 items-center justify-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ExpandChevron open={!folded} className="size-3.5" />
    </button>
  );
}
