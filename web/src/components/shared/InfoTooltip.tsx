import { Info } from 'lucide-react';

import { TappableTooltip } from '@/components/shared/TappableTooltip';
import { t } from '@/lib/i18n';
import type { TooltipText } from '@/lib/tooltip-note';

type InfoTooltipProps = {
  tooltip: TooltipText;
  label?: string;
};

/** Like WarningTooltip, the focusable icon has a role and a name, and the tooltip describes it. */
export function InfoTooltip({
  tooltip,
  label = t('shared.infoTooltip.moreInformation'),
}: InfoTooltipProps) {
  return (
    <TappableTooltip tooltip={tooltip} delay={100} trackCursorAxis="none">
      <span
        role="img"
        aria-label={label}
        className="relative inline-flex text-muted-foreground hover:text-foreground pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5"
      >
        <Info aria-hidden className="size-3.5" />
      </span>
    </TappableTooltip>
  );
}
