import { InsightsTile } from '@/components/features/insights/InsightsTile';
import { InsightsTiles } from '@/components/features/insights/InsightsTiles';
import {
  type LineMaintenance,
  rateChangeOf,
  slotsOf,
  spendOf,
  unpricedOf,
} from '@/lib/maintenance';

export function MaintenanceTiles({ line }: { line: LineMaintenance }) {
  const rate = rateChangeOf(line.correctionRate);
  const { measures } = line;

  return (
    <InsightsTiles label="Maintenance measures">
      <InsightsTile
        label="Corrections per run"
        value={rate.value}
        detail={rate.detail}
        tooltip="Corrections on the line's stations in the last 30 days, per run, against the 30 days before."
      />
      <InsightsTile
        label="Patterns filed"
        value={String(measures.filed)}
        detail={`${measures.dismissed} dismissed`}
      />
      <InsightsTile
        label="Maintenance pull requests"
        value={`${measures.merged} merged`}
        detail={`${measures.closed} closed without a merge, ${slotsOf(line)}`}
      />
      <InsightsTile
        label="History checks"
        value={`${measures.caught} caught`}
        detail={`of ${measures.checked} corrections checked`}
      />
      <InsightsTile
        label="Grouping spend this month"
        value={spendOf(line)}
        detail={unpricedOf(line)}
        tooltip="Spotlight groups corrections with a model. Grouping stops for the month at the cap."
      />
    </InsightsTiles>
  );
}
