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
    <InsightsTiles label={t('maintenance.maintenanceTiles.label')}>
      <InsightsTile
        label={t('maintenance.maintenanceTiles.correctionsPerRun')}
        value={rate.value}
        detail={withoutRunOf(line) ?? rate.detail}
        tooltip={t('maintenance.maintenanceTiles.correctionsPerRunTooltip')}
      />
      <InsightsTile
        label={t('maintenance.maintenanceTiles.pullRequests')}
        value={t('maintenance.maintenanceTiles.merged', {
          merged: measures.merged,
        })}
        detail={closedOf(line)}
      />
      <InsightsTile
        label={t('maintenance.maintenanceTiles.historyChecks')}
        value={t('maintenance.maintenanceTiles.caught', {
          caught: measures.caught,
        })}
        detail={t('maintenance.maintenanceTiles.correctionsChecked', {
          count: measures.checked,
        })}
        tooltip={t('maintenance.maintenanceTiles.historyChecksTooltip')}
      />
    </InsightsTiles>
  );
}
