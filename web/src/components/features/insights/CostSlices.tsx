import { useState } from 'react';

import { InsightsCard } from '@/components/features/insights/InsightsCard';
import { InsightsLink } from '@/components/features/insights/InsightsLink';
import {
  EDGE_INDENT,
  LEAD_CELL,
  ROW_DIVIDER,
  TABLE_ROW,
} from '@/components/shared/nested-table/nested-rows';
import { NestedCell } from '@/components/shared/nested-table/NestedCell';
import { NestedTable } from '@/components/shared/nested-table/NestedTable';
import { Segmented } from '@/components/shared/Segmented';
import { t } from '@/lib/i18n';
import { spentIn } from '@/lib/inbox';
import {
  COST_DIMENSIONS,
  type CostDimension,
  type CostSlice,
  formatCount,
  formatShare,
  RUN_SLICES_NOTE,
  SLICE_TITLE,
  type SliceNamer,
  sliceFilter,
  sliceHeadings,
} from '@/lib/insights';
import { cn } from '@/lib/utils';

const SPEND_BY: Record<CostDimension, string> = {
  harness: t('insights.costSlices.spendByHarness'),
  model: t('insights.costSlices.spendByModel'),
  station: t('insights.costSlices.spendByStation'),
  repository: t('insights.costSlices.spendByRepository'),
};

type CostSlicesProps = {
  slicesOf: (dimension: CostDimension) => readonly CostSlice[];
  currency: string;
  named: SliceNamer;
};

export function CostSlices({ slicesOf, currency, named }: CostSlicesProps) {
  const [dimension, setDimension] = useState<CostDimension>('harness');
  const slices = slicesOf(dimension);
  const heading =
    COST_DIMENSIONS.find((each) => each.id === dimension)?.label ?? '';

  return (
    <InsightsCard
      flat
      title={SLICE_TITLE}
      description={RUN_SLICES_NOTE}
      actions={
        <Segmented
          label={t('insights.costSlices.splitTheSpendBy')}
          segments={COST_DIMENSIONS}
          value={dimension}
          onChange={setDimension}
        />
      }
    >
      {slices.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t('insights.costSlices.nothingPriced')}
        </p>
      ) : (
        <NestedTable
          label={SPEND_BY[dimension]}
          headings={sliceHeadings(heading)}
          compact
        >
          {slices.map((slice) => {
            const label = named(slice.kind, slice.key);
            const filter =
              slice.traced && slice.kind !== 'tool-models'
                ? sliceFilter(dimension, slice.key)
                : null;

            return (
              <li
                key={`${slice.kind}:${slice.key ?? ''}`}
                data-slot="cost-slice"
                className={cn(TABLE_ROW, ROW_DIVIDER)}
              >
                <span className={cn(LEAD_CELL, EDGE_INDENT)}>
                  <span className="truncate text-foreground">
                    {filter ? (
                      <InsightsLink tab="traces" filter={filter}>
                        {label}
                      </InsightsLink>
                    ) : (
                      label
                    )}
                  </span>
                </span>
                <NestedCell heading={t('insights.costSlices.share')}>
                  <span className="inline-flex items-center justify-end gap-2.5">
                    <span className="w-9 text-right">
                      {formatShare(slice.share)}
                    </span>
                    <span
                      aria-hidden
                      className="h-1.5 w-12 overflow-hidden rounded-full bg-chart-primary/12"
                    >
                      <span
                        className="block h-full rounded-full bg-chart-primary"
                        style={{ width: `${(slice.share ?? 0) * 100}%` }}
                      />
                    </span>
                  </span>
                </NestedCell>
                <NestedCell heading={t('insights.costSlices.runs')}>
                  {formatCount(slice.runs)}
                </NestedCell>
                <NestedCell heading={t('insights.costSlices.spend')} strong>
                  {spentIn(slice.amount, currency)}
                </NestedCell>
              </li>
            );
          })}
        </NestedTable>
      )}
    </InsightsCard>
  );
}
