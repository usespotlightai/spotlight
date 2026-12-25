import { ArrowUp, Square } from 'lucide-react';

import { DisabledReasonTooltip } from '@/components/shared/DisabledReasonTooltip';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { t } from '@/lib/i18n';

type SendOrStopProps = {
  onStop: (() => void) | null;
  unsendable: boolean;
  heldBecause?: string | null;
};

export function SendOrStop({
  onStop,
  unsendable,
  heldBecause = null,
}: SendOrStopProps) {
  if (onStop) {
    return (
      <Tooltip>
        <TooltipTrigger
          iconOnly
          render={
            <Button
              type="button"
              size="icon-md"
              onClick={onStop}
              aria-label={t('shared.sendOrStop.stop')}
            />
          }
        >
          <Square className="size-3 fill-current" />
        </TooltipTrigger>
        <TooltipContent>{t('shared.sendOrStop.stopTheAgent')}</TooltipContent>
      </Tooltip>
    );
  }

  if (heldBecause !== null) {
    return (
      <DisabledReasonTooltip reason={heldBecause}>
        {(describedBy) => (
          <Button
            type="submit"
            size="icon-md"
            disabled
            aria-label={t('shared.sendOrStop.send')}
            aria-describedby={describedBy}
          >
            <ArrowUp />
          </Button>
        )}
      </DisabledReasonTooltip>
    );
  }

  return (
    <Tooltip>
      <TooltipTrigger
        iconOnly
        render={
          <Button
            type="submit"
            size="icon-md"
            disabled={unsendable}
            aria-label={t('shared.sendOrStop.send')}
          />
        }
      >
        <ArrowUp />
      </TooltipTrigger>
      <TooltipContent>{t('shared.sendOrStop.send')}</TooltipContent>
    </Tooltip>
  );
}
