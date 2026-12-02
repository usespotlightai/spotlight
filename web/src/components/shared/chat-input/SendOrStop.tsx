import { ArrowUp, Square } from 'lucide-react';

import { DisabledReasonTooltip } from '@/components/shared/DisabledReasonTooltip';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';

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
              aria-label="Stop"
            />
          }
        >
          <Square className="size-3 fill-current" />
        </TooltipTrigger>
        <TooltipContent>Stop the agent</TooltipContent>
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
            aria-label="Send"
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
            aria-label="Send"
          />
        }
      >
        <ArrowUp />
      </TooltipTrigger>
      <TooltipContent>Send</TooltipContent>
    </Tooltip>
  );
}
