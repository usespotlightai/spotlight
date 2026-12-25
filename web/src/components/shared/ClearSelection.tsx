import { X } from 'lucide-react';

import { ShortcutHint } from '@/components/shared/shortcut/ShortcutHint';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { t } from '@/lib/i18n';

export function ClearSelection({ onClear }: { onClear: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger
        iconOnly
        render={
          <Button
            variant="ghost"
            size="icon-md"
            onClick={onClear}
            aria-label={t('shared.clearSelection.clearSelection')}
          />
        }
      >
        <X />
      </TooltipTrigger>
      <TooltipContent side="top">
        <ShortcutHint id="list.clear">
          {t('shared.clearSelection.clearTheSelection')}
        </ShortcutHint>
      </TooltipContent>
    </Tooltip>
  );
}
