import type { ReactNode, Ref } from 'react';

import { ICON_ACTION } from '@/components/shared/icon-action';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

type IconActionProps = {
  ref?: Ref<HTMLButtonElement>;
  label: string;
  tip?: ReactNode;
  pressed?: boolean;
  expanded?: boolean;
  disabled?: boolean;
  focusNext?: boolean;
  onClick: () => void;
  children: ReactNode;
};

export function IconAction({
  ref,
  label,
  tip,
  pressed,
  expanded,
  disabled,
  focusNext,
  onClick,
  children,
}: IconActionProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        iconOnly
        render={
          <button
            ref={ref}
            type="button"
            aria-label={label}
            aria-pressed={pressed}
            aria-expanded={expanded}
            disabled={disabled}
            data-focus-next={focusNext === true || undefined}
            onClick={onClick}
            className={cn(
              ICON_ACTION,
              'disabled:pointer-events-none disabled:opacity-50',
              pressed === true && 'bg-accent text-foreground',
            )}
          >
            {children}
          </button>
        }
      />
      <TooltipContent side="bottom" align="center">
        {tip ?? label}
      </TooltipContent>
    </Tooltip>
  );
}
