import type { ReactNode } from 'react';

import { InfoTooltip } from '@/components/shared/InfoTooltip';
import { nonEmpty } from '@/lib/non-empty';
import { hasTooltip, type TooltipText } from '@/lib/tooltip-note';

type SettingsSectionProps = {
  id?: string;
  title?: string;
  description?: TooltipText;
  action?: ReactNode;
  listLabel?: string;
  children: ReactNode;
};

export function SettingsSection({
  id,
  title,
  description,
  action,
  listLabel,
  children,
}: SettingsSectionProps) {
  const Body = nonEmpty(listLabel) ? 'ul' : 'div';

  return (
    <section id={id} className="flex scroll-mt-6 flex-col gap-3">
      {(nonEmpty(title) || Boolean(action)) && (
        <div className="flex min-h-7 items-center justify-between gap-2.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <h2 className="font-medium text-foreground text-sm">{title}</h2>
            {hasTooltip(description) && <InfoTooltip tooltip={description} />}
          </span>

          {action}
        </div>
      )}

      <Body
        aria-label={listLabel}
        className="group/rows divide-y-[0.5px] divide-border overflow-hidden rounded-xl border-[0.5px] border-border bg-card"
      >
        {children}
      </Body>
    </section>
  );
}
