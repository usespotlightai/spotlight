import { InsightsTile } from '@/components/features/insights/InsightsTile';
import { InsightsTiles } from '@/components/features/insights/InsightsTiles';
import {
  capOf,
  closedOf,
  type LineMaintenance,
  rateChangeOf,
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
        tooltip="Corrections on the line's stations in the last 30 days, per run, compared with the 30 days before."
      />
      <InsightsTile
        label="Maintenance pull requests"
        value={`${measures.merged} merged`}
        detail={closedOf(line)}
      />
      <InsightsTile
        label="History checks"
        value={`${measures.caught} caught`}
        detail={`of ${measures.checked} corrections checked`}
        tooltip="A new check runs against past corrections. It catches a correction if it fails before the fix and passes after it."
      />
      <InsightsTile
        label="Grouping spend"
        value={spendOf(line)}
        detail={capOf(line)}
        tooltip={`Spotlight groups corrections with a model. Grouping stops for the month at the cap.${unpricedOf(line) ?? ''}`}
      />
    </InsightsTiles>
  );
}
