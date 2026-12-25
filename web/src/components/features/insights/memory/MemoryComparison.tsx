import { DeltaGlyph } from '@/components/features/insights/DeltaGlyph';
import {
  EDGE_INDENT,
  ROW_DIVIDER,
} from '@/components/shared/nested-table/nested-rows';
import { NestedCell } from '@/components/shared/nested-table/NestedCell';
import { NestedTable } from '@/components/shared/nested-table/NestedTable';
import { t } from '@/lib/i18n';
import { MEMORY_COMPARISON_HEADINGS } from '@/lib/insights-memory';
import { comparedRows, type MeasureVerdict } from '@/lib/tally-comparison';
import { cn } from '@/lib/utils';

type MemoryComparisonProps = {
  runs: { readonly without: number; readonly with: number };
  verdicts: readonly MeasureVerdict[];
};

export function MemoryComparison({ runs, verdicts }: MemoryComparisonProps) {
  return (
    <NestedTable
      label={t('insights.memoryComparison.runsWithoutMemoriesComparedWith')}
      headings={MEMORY_COMPARISON_HEADINGS}
    >
      {comparedRows({ one: runs.without, other: runs.with }, verdicts).map(
        (row) => (
          <li
            key={row.id}
            data-slot="compared-measure"
            className={cn(
              'col-span-full grid grid-cols-2 items-center gap-x-6 gap-y-2 py-2 pr-2 @4xl:grid-cols-subgrid @lg:group-data-compact/nested:grid-cols-subgrid',
              ROW_DIVIDER,
            )}
          >
            <span
              className={cn(
                'col-span-full min-w-0 text-foreground @4xl:col-span-1 @lg:group-data-compact/nested:col-span-1',
                EDGE_INDENT,
              )}
            >
              {row.label}
            </span>
            <NestedCell heading={t('insights.memoryComparison.without')}>
              {row.one}
            </NestedCell>
            <NestedCell heading={t('insights.memoryComparison.with')} strong>
              {row.other}
            </NestedCell>
            <NestedCell heading={t('insights.memoryComparison.change')}>
              <span className="flex @4xl:justify-end">
                {row.delta ? <DeltaGlyph delta={row.delta} /> : '–'}
              </span>
            </NestedCell>
          </li>
        ),
      )}
    </NestedTable>
  );
}
