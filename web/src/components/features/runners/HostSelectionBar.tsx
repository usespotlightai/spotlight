import { X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { t } from '@/lib/i18n';

type HostSelectionBarProps = {
  count: number;
  deleting: boolean;
  onDelete: () => void;
  onClear: () => void;
};

export function HostSelectionBar({
  count,
  deleting,
  onDelete,
  onClear,
}: HostSelectionBarProps) {
  if (count === 0) {
    return null;
  }

  return (
    <div
      data-slot="host-selection-bar"
      className="-translate-x-1/2 absolute bottom-4 left-1/2 z-20 flex animate-in items-center gap-1 rounded-full border-[0.5px] border-border bg-popover px-2 py-1.5 shadow-overlay duration-150 fade-in slide-in-from-bottom-2 ease-out-quad"
    >
      <span className="px-2 text-muted-foreground text-xs tabular-nums">
        {t('runners.hostSelectionBar.totalSelected', { total: count })}
      </span>

      <Button variant="outline" disabled={deleting} onClick={onDelete}>
        {deleting
          ? t('runners.hostSelectionBar.deleting')
          : t('runners.hostSelectionBar.delete')}
      </Button>

      <Tooltip>
        <TooltipTrigger
          iconOnly
          render={
            <Button
              variant="ghost"
              size="icon-md"
              onClick={onClear}
              aria-label={t('runners.hostSelectionBar.clearSelection')}
            />
          }
        >
          <X />
        </TooltipTrigger>
        <TooltipContent side="top">
          {t('runners.hostSelectionBar.clearTheSelection')}
        </TooltipContent>
      </Tooltip>
    </div>
  );
}
