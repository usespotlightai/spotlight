import { InsightsTile } from '@/components/features/insights/InsightsTile';
import { InsightsTiles } from '@/components/features/insights/InsightsTiles';
import {
  closedOf,
  type LineMaintenance,
  rateChangeOf,
  unattributedOf,
} from '@/lib/maintenance';

export function MaintenanceTiles({ line }: { line: LineMaintenance }) {
  const rate = rateChangeOf(line.correctionRate);
  const { measures } = line;

  return (
    <InsightsTiles label="Maintenance measures">
      <InsightsTile
        label="Corrections per run"
        value={rate.value}
        detail={unattributedOf(line) ?? rate.detail}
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
    </InsightsTiles>
  );
}
