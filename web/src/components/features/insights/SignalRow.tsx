import type { ReactNode } from 'react';

import { SignalDumbbell } from '@/components/features/insights/SignalDumbbell';
import {
  EDGE_INDENT,
  LEAD_CELL,
  OUTER_DIVIDER,
  OUTER_GUIDE,
  OUTER_INDENT,
  ROW_DIVIDER,
  TABLE_ROW,
} from '@/components/shared/nested-table/nested-rows';
import { NestedCell } from '@/components/shared/nested-table/NestedCell';
import { t } from '@/lib/i18n';
import {
  formatSignal,
  type SignalReading,
  signalLabel,
  signalValue,
} from '@/lib/insights';
import { cn } from '@/lib/utils';

const COMPARED = [
  { id: 'now', heading: t('insights.signalRow.thisPeriod') },
  { id: 'before', heading: t('insights.signalRow.periodBefore') },
  { id: 'team', heading: t('insights.signalRow.allStations') },
  { id: 'flaggedAbove', heading: t('insights.signalRow.flaggedAbove') },
] as const;

type SignalRowProps = {
  reading: SignalReading;
  nested?: boolean;
  action?: ReactNode;
};

export function SignalRow({ reading, nested = true, action }: SignalRowProps) {
  const acted = Boolean(action);

  return (
    <li
      data-slot="signal-reading"
      className={cn(
        TABLE_ROW,
        nested ? [OUTER_GUIDE, OUTER_DIVIDER] : ROW_DIVIDER,
      )}
    >
      <span
        className={cn(
          LEAD_CELL,
          'text-foreground',
          nested ? OUTER_INDENT : EDGE_INDENT,
        )}
      >
        <span className="truncate">{signalLabel(reading.signal)}</span>
      </span>

      <div
        role="img"
        aria-label={formatSignal(reading)}
        className="col-span-full min-w-0 pl-(--cell-indent,0.5rem) @4xl:col-span-1 @4xl:pl-0 @lg:group-data-compact/nested:col-span-1 @lg:group-data-compact/nested:pl-0"
      >
        <SignalDumbbell reading={reading} />
      </div>

      {COMPARED.map(({ id, heading }) => (
        <NestedCell key={id} heading={heading} strong={id === 'now'}>
          {signalValue(reading, reading[id])}
        </NestedCell>
      ))}

      {acted && (
        <span className="col-span-full flex justify-end @4xl:col-span-1 @lg:group-data-compact/nested:col-span-1">
          {action}
        </span>
      )}
    </li>
  );
}
