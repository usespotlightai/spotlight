import { X } from 'lucide-react';

import { ShortcutHint } from '@/components/shared/shortcut/ShortcutHint';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';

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
            aria-label="Clear selection"
          />
        }
      >
        <X />
      </TooltipTrigger>
      <TooltipContent side="top">
        <ShortcutHint id="list.clear">Clear the selection</ShortcutHint>
      </TooltipContent>
    </Tooltip>
  );
}
