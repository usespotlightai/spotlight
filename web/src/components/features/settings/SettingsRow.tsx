import type { ReactNode } from 'react';

import { WithTooltip } from '@/components/shared/WithTooltip';
import { nonEmpty } from '@/lib/non-empty';
import { hasTooltip, type TooltipText } from '@/lib/tooltip-note';
import { cn } from '@/lib/utils';

type SettingsRowProps = {
  label: string;
  // The label is a name from code, such as an environment variable.
  code?: boolean;
  description?: ReactNode;
  // What pointing at the label says.
  tooltip?: TooltipText;
  htmlFor?: string;
  leading?: ReactNode;
  stack?: boolean;
  // The menu at the end. Where another row of the list has one, a row without keeps its space.
  actions?: ReactNode;
  children?: ReactNode;
};

const LABEL = 'break-words font-medium text-foreground text-sm';

const CODE = 'wrap-anywhere font-mono text-foreground text-xs leading-5';

export function SettingsRow({
  label,
  code = false,
  description,
  tooltip,
  htmlFor,
  leading,
  stack = false,
  actions,
  children,
}: SettingsRowProps) {
  return (
    <div className="flex min-h-12 items-center gap-3 px-4 py-2">
      {leading}
      <div
        className={cn(
          'flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-2',
          stack && '@max-md/pane:flex-col @max-md/pane:items-start',
        )}
      >
        <div
          className={cn(
            'flex min-w-0 max-w-full flex-1 basis-36 flex-col gap-0.5',
            stack && '@max-md/pane:basis-auto',
          )}
        >
          {nonEmpty(htmlFor) ? (
            <label htmlFor={htmlFor} className={LABEL}>
              {label}
            </label>
          ) : hasTooltip(tooltip) ? (
            <WithTooltip tooltip={tooltip}>
              <span className={cn(code ? CODE : LABEL, 'w-fit max-w-full')}>
                {label}
              </span>
            </WithTooltip>
          ) : (
            <span className={code ? CODE : LABEL}>{label}</span>
          )}

          {Boolean(description) && (
            <span className="break-words text-muted-foreground text-xs">
              {description}
            </span>
          )}
        </div>

        {Boolean(children) && (
          <div
            className={cn(
              'flex shrink-0 items-center',
              stack && '@max-md/pane:w-full',
            )}
          >
            {children}
          </div>
        )}
      </div>

      <div
        data-slot="row-actions"
        className="flex min-w-7 shrink-0 items-center justify-end gap-2 empty:hidden group-has-[[data-slot=row-actions]:not(:empty)]/rows:flex"
      >
        {actions}
      </div>
    </div>
  );
}
