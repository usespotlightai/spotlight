import { t } from '@/lib/i18n';
import type { TileBones } from '@/lib/insights-tiles';

export const MAINTENANCE_TILES: readonly TileBones[] = [
  { label: t('maintenance.maintenanceTiles.correctionsPerRun'), detail: true },
  {
    label: t('maintenance.maintenanceTiles.maintenancePullRequests'),
    detail: true,
  },
  { label: t('maintenance.maintenanceTiles.historyChecks'), detail: true },
];
