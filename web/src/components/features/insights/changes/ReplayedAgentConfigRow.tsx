import { BestValueMark } from '@/components/features/insights/BestValueMark';
import {
  EDGE_INDENT,
  ROW_DIVIDER,
} from '@/components/shared/nested-table/nested-rows';
import { NestedCell } from '@/components/shared/nested-table/NestedCell';
import { WithTooltip } from '@/components/shared/WithTooltip';
import { t } from '@/lib/i18n';
import { spentIn } from '@/lib/inbox';
import { formatCount, formatShare } from '@/lib/insights';
import { formatSource, type ReplayedPoint } from '@/lib/insights-candidates';
import { cn } from '@/lib/utils';

type ReplayedAgentConfigRowProps = {
  point: ReplayedPoint;
  currency: string;
};

export function ReplayedAgentConfigRow({
  point,
  currency,
}: ReplayedAgentConfigRowProps) {
  return (
    <li
      data-slot="replayed-agent-config-row"
      className={cn(
        'relative col-span-full grid grid-cols-2 items-center gap-x-6 gap-y-2 py-2 pr-2 @4xl:grid-cols-subgrid @lg:group-data-compact/nested:grid-cols-subgrid',
        ROW_DIVIDER,
      )}
    >
      <div
        className={cn(
          'col-span-full flex min-w-0 items-center gap-2 @4xl:col-span-1 @lg:group-data-compact/nested:col-span-1',
          EDGE_INDENT,
        )}
      >
        {point.mark === 'baseline' ? (
          <WithTooltip tooltip={point.label}>
            <span className="min-w-0 truncate text-foreground">
              {t('insights.replayedAgentConfigRow.liveConfigReplayed')}
            </span>
          </WithTooltip>
        ) : (
          <span className="min-w-0 truncate text-foreground">
            {point.label}
          </span>
        )}
        {point.frontier && <BestValueMark />}
      </div>
      <NestedCell
        heading={t('insights.replayedAgentConfigRow.source')}
        numeric={false}
      >
        {formatSource(point.mark)}
      </NestedCell>
      <NestedCell heading={t('insights.replayedAgentConfigRow.runsScored')}>
        {formatCount(point.scored)}
      </NestedCell>
      <NestedCell
        heading={t('insights.replayedAgentConfigRow.costPerRun')}
        strong
      >
        {spentIn(point.cost, currency)}
      </NestedCell>
      <NestedCell
        heading={t('insights.replayedAgentConfigRow.replaySuccess')}
        strong
      >
        {formatShare(point.value)}
      </NestedCell>
      <NestedCell heading={t('insights.replayedAgentConfigRow.heldOut')}>
        {point.heldOut ?? '–'}
      </NestedCell>
    </li>
  );
}
