import { InsightsCard } from '@/components/features/insights/InsightsCard';
import {
  EDGE_INDENT,
  LEAD_CELL,
  ROW_DIVIDER,
  TABLE_ROW,
} from '@/components/shared/nested-table/nested-rows';
import { NestedCell } from '@/components/shared/nested-table/NestedCell';
import { NestedTable } from '@/components/shared/nested-table/NestedTable';
import { t } from '@/lib/i18n';
import { spentIn } from '@/lib/inbox';
import {
  formatCount,
  formatShare,
  PURPOSE_HEADINGS,
  PURPOSE_NOTE,
  PURPOSE_TITLE,
  type PurposeSlice,
  SPEND_PURPOSE_LABELS,
} from '@/lib/insights';
import { cn } from '@/lib/utils';

type SpendByPurposeProps = {
  purposes: readonly PurposeSlice[];
  currency: string;
};

export function SpendByPurpose({ purposes, currency }: SpendByPurposeProps) {
  return (
    <InsightsCard flat title={PURPOSE_TITLE} description={PURPOSE_NOTE}>
      {purposes.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t('insights.spendByPurpose.nothingPriced')}
        </p>
      ) : (
        <NestedTable
          label={t('insights.spendByPurpose.spendByWhatItPaid')}
          headings={PURPOSE_HEADINGS}
          compact
        >
          {purposes.map((slice) => (
            <li
              key={slice.purpose}
              data-slot="purpose-slice"
              className={cn(TABLE_ROW, ROW_DIVIDER)}
            >
              <span className={cn(LEAD_CELL, EDGE_INDENT)}>
                <span className="truncate text-foreground">
                  {SPEND_PURPOSE_LABELS[slice.purpose]}
                </span>
              </span>
              <NestedCell heading={t('insights.spendByPurpose.share')}>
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
              <NestedCell heading={t('insights.spendByPurpose.runs')}>
                {formatCount(slice.runs)}
              </NestedCell>
              <NestedCell heading={t('insights.spendByPurpose.spend')} strong>
                {spentIn(slice.amount, currency)}
              </NestedCell>
            </li>
          ))}
        </NestedTable>
      )}
    </InsightsCard>
  );
}
