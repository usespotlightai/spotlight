import { Play } from 'lucide-react';

import { ShortcutHint } from '@/components/shared/shortcut/ShortcutHint';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { t } from '@/lib/i18n';

export function ResumeButton({ onClick }: { onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" onClick={onClick} />}>
        <Play className="size-3.5" aria-hidden />
        {t('hold.resumeButton.resume')}
      </TooltipTrigger>
      <TooltipContent side="bottom">
        <ShortcutHint id="task.resume">
          {t('hold.resumeButton.resumeTheLine')}
        </ShortcutHint>
      </TooltipContent>
    </Tooltip>
  );
}
