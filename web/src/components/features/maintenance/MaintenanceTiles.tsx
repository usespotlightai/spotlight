import { InsightsTile } from '@/components/features/insights/InsightsTile';
import { InsightsTiles } from '@/components/features/insights/InsightsTiles';
import { t } from '@/lib/i18n';
import {
  closedOf,
  type LineMaintenance,
  rateChangeOf,
  withoutRunOf,
} from '@/lib/maintenance';

export function MaintenanceTiles({ line }: { line: LineMaintenance }) {
  const rate = rateChangeOf(line.correctionRate);
  const { measures } = line;

  return (
    <InsightsTiles
      label={t('maintenance.maintenanceTiles.maintenanceMeasures')}
    >
      <InsightsTile
        label={t('maintenance.maintenanceTiles.correctionsPerRun')}
        value={rate.value}
        detail={withoutRunOf(line) ?? rate.detail}
        tooltip={t(
          'maintenance.maintenanceTiles.correctionsOnTheLinesStations',
        )}
      />
      <InsightsTile
        label={t('maintenance.maintenanceTiles.maintenancePullRequests')}
        value={t('maintenance.maintenanceTiles.mergedMerged', {
          merged: measures.merged,
        })}
        detail={closedOf(line)}
      />
      <InsightsTile
        label={t('maintenance.maintenanceTiles.historyChecks')}
        value={t('maintenance.maintenanceTiles.caughtCaught', {
          caught: measures.caught,
        })}
        detail={t('maintenance.maintenanceTiles.ofCorrectionsChecked', {
          count: measures.checked,
        })}
        tooltip={t('maintenance.maintenanceTiles.aNewCheckRunsAgainst')}
      />
    </InsightsTiles>
  );
}
