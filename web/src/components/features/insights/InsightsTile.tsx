import type { ReactNode } from 'react';

import { DeltaGlyph } from '@/components/features/insights/DeltaGlyph';
import { InsightsLink } from '@/components/features/insights/InsightsLink';
import { TileSparkline } from '@/components/features/insights/TileSparkline';
import { InfoTooltip } from '@/components/shared/InfoTooltip';
import { t } from '@/lib/i18n';
import type { ShownDelta, TileDrill } from '@/lib/insights';
import { hasTooltip, type TooltipText } from '@/lib/tooltip-note';
import { cn } from '@/lib/utils';

const AGAINST = t('insights.insightsTile.againstThePreviousPeriod');

type InsightsTileProps = {
  label: string;
  value: string;
  detail?: ReactNode;
  tooltip?: TooltipText;
  delta?: ShownDelta | null;
  drill?: TileDrill;
  trend?: readonly (number | null)[];
  visual?: ReactNode;
  className?: string;
};

export function InsightsTile({
  label,
  value,
  detail,
  tooltip,
  delta,
  drill,
  trend,
  visual,
  className,
}: InsightsTileProps) {
  const sparkline = trend !== undefined && trend.length > 1;

  return (
    <div
      data-slot="insights-tile"
      className={cn(
        'flex min-h-[7.625rem] min-w-0 flex-col gap-1 overflow-hidden rounded-lg border border-border px-3 py-3 @md/pane:px-4',
        className,
      )}
    >
      <dt className="flex min-h-5 items-start gap-1.5 text-muted-foreground text-sm leading-5">
        <span className="line-clamp-2" title={label}>
          {label}
        </span>
        {hasTooltip(tooltip) && (
          <span className="flex h-5 shrink-0 items-center">
            <InfoTooltip tooltip={tooltip} />
          </span>
        )}
      </dt>
      <dd className="@container flex flex-1 flex-col">
        <span className="flex flex-col items-start gap-0.5">
          <span className="font-medium text-foreground text-xl tabular-nums leading-7">
            {drill ? (
              <InsightsLink tab={drill.tab} filter={drill.filter}>
                {value}
              </InsightsLink>
            ) : (
              value
            )}
          </span>
          {delta && (
            <span className="text-sm leading-5">
              <DeltaGlyph delta={delta} tooltip={AGAINST} />
            </span>
          )}
          {Boolean(detail) && (
            <span className="text-muted-foreground text-sm leading-5">
              {detail}
            </span>
          )}
        </span>
        {(sparkline || Boolean(visual)) && (
          <span className="mt-auto pt-2">
            {visual ??
              (sparkline && (
                <TileSparkline
                  label={t('insights.insightsTile.labelDayByDay', { label })}
                  values={trend}
                />
              ))}
          </span>
        )}
      </dd>
    </div>
  );
}
