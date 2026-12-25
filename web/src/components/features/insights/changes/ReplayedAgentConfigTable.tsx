import { ReplayedAgentConfigRow } from '@/components/features/insights/changes/ReplayedAgentConfigRow';
import { NestedTable } from '@/components/shared/nested-table/NestedTable';
import { t } from '@/lib/i18n';
import {
  REPLAYED_HEADINGS,
  type ReplayedPoint,
} from '@/lib/insights-candidates';

type ReplayedAgentConfigTableProps = {
  points: readonly ReplayedPoint[];
  currency: string;
};

export function ReplayedAgentConfigTable({
  points,
  currency,
}: ReplayedAgentConfigTableProps) {
  return (
    <div className="mt-4">
      <NestedTable
        label={t('insights.replayedAgentConfigTable.replayedConfigs')}
        headings={REPLAYED_HEADINGS}
      >
        {points.map((point) => (
          <ReplayedAgentConfigRow
            key={point.key}
            point={point}
            currency={currency}
          />
        ))}
      </NestedTable>
    </div>
  );
}
