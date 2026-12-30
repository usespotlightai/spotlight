import { Check, ChevronDown } from 'lucide-react';
import { type ReactNode, useState } from 'react';

import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

type SetupStepProps = {
  title: string;
  description: string;
  done: boolean;
  action: ReactNode;
  disabled: boolean;
};

export function SetupStep({
  title,
  description,
  done,
  action,
  disabled,
}: SetupStepProps) {
  const [expanded, setExpanded] = useState(false);

  const revisable = done && Boolean(action);
  const showAction = !done || expanded;

  const [clipped, setClipped] = useState(!showAction);
  if (!showAction && !clipped) {
    setClipped(true);
  }

  const heading = (
    <div>
      <p className="font-medium text-foreground text-sm leading-6">{title}</p>
      <p className="text-muted-foreground text-sm leading-6">{description}</p>
    </div>
  );

  return (
    <li className="flex items-start gap-3">
      <span className="sr-only">
        {done
          ? t('onboarding.setupStep.done')
          : t('onboarding.setupStep.notDone')}
      </span>
      <span
        aria-hidden
        className={
          done
            ? 'mt-1 flex size-4 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white dark:bg-emerald-500'
            : 'mt-1 size-4 shrink-0 rounded-full border border-muted-foreground/40'
        }
      >
        {done && <Check className="size-3" />}
      </span>

      <div className="flex min-w-0 flex-1 flex-col items-start">
        {revisable ? (
          <button
            type="button"
            onClick={() => setExpanded((open) => !open)}
            aria-expanded={expanded}
            className="flex w-full items-start justify-between gap-2 rounded-sm text-left focus-visible:outline-2 focus-visible:outline-ring/50 focus-visible:outline-offset-4"
          >
            {heading}
            <ChevronDown
              className={cn(
                'mt-1.5 size-3.5 shrink-0 text-muted-foreground transition-transform duration-200',
                expanded && 'rotate-180',
              )}
              aria-hidden
            />
          </button>
        ) : (
          heading
        )}

        {Boolean(action) && (
          <div
            className={cn(
              'grid w-full transition-all duration-200 ease-out',
              showAction
                ? 'grid-rows-[1fr] opacity-100'
                : 'grid-rows-[0fr] opacity-0',
            )}
            onTransitionEnd={() => {
              if (showAction) {
                setClipped(false);
              }
            }}
          >
            <div
              className={cn('min-h-0 min-w-0', clipped && 'overflow-hidden')}
            >
              <div
                className={cn('pt-4', disabled && 'opacity-50')}
                inert={disabled || !showAction}
              >
                {action}
              </div>
            </div>
          </div>
        )}
      </div>
    </li>
  );
}
