import { InsightsSection } from '@/components/features/insights/InsightsSection';
import { InsightsTableSkeleton } from '@/components/features/insights/InsightsTableSkeleton';
import { InsightsTilesSkeleton } from '@/components/features/insights/InsightsTilesSkeleton';
import { MAINTENANCE_TILES } from '@/components/features/maintenance/maintenance-tiles';
import { MaintenanceTiles } from '@/components/features/maintenance/MaintenanceTiles';
import { PatternTable } from '@/components/features/maintenance/PatternTable';
import { StationDeliveryWarning } from '@/components/features/maintenance/StationDeliveryWarning';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { useLineMaintenance } from '@/hooks/api/useMaintenance';
import { t } from '@/lib/i18n';
import {
  listedPatterns,
  MAINTENANCE_STATION_SETTING,
  PATTERN_HEADINGS,
} from '@/lib/maintenance';
import { failed, loading } from '@/lib/query';

type LinePatternsProps = {
  slug: string;
  teamId: string;
  lineId: string;
  name: string;
};

export function LinePatterns({
  slug,
  teamId,
  lineId,
  name,
}: LinePatternsProps) {
  const found = useLineMaintenance(teamId, lineId);
  const line = found.data;

  if (loading(found)) {
    return (
      <InsightsSection title={name}>
        <LoadingStatus
          label={t('maintenance.linePatterns.loadingThePatternsOnName', {
            name,
          })}
          className="flex flex-col gap-10"
        >
          <InsightsTilesSkeleton
            label={t('maintenance.linePatterns.maintenanceMeasures')}
            tiles={MAINTENANCE_TILES}
          />
          <InsightsTableSkeleton
            label={t('maintenance.linePatterns.loadingThePatterns')}
            headers={PATTERN_HEADINGS.map((heading) => heading.label)}
            rows={1}
          />
        </LoadingStatus>
      </InsightsSection>
    );
  }

  if (failed(found) || !line) {
    return (
      <InsightsSection title={name}>
        <CouldNotLoad
          what={t('maintenance.linePatterns.thePatternsOnName', { name })}
          retrying={found.isFetching}
          onRetry={() => void found.refetch()}
        />
      </InsightsSection>
    );
  }

  const needsStation = line.needsStation && (
    <p className="text-muted-foreground text-sm">
      {t('maintenance.linePatterns.codeFixesWaitUntilThe')}
      <br />
      {MAINTENANCE_STATION_SETTING}
    </p>
  );

  if (!line.enabled) {
    return (
      <InsightsSection
        title={name}
        aside={t('maintenance.linePatterns.maintenanceIsOff')}
      >
        {needsStation}
      </InsightsSection>
    );
  }

  return (
    <InsightsSection title={name}>
      {needsStation}
      {line.stationWarning !== null && (
        <StationDeliveryWarning
          warning={line.stationWarning}
          delivers={line.stationDelivers}
          setting
        />
      )}
      <MaintenanceTiles line={line} />
      <PatternTable
        slug={slug}
        teamId={teamId}
        patterns={listedPatterns(line)}
      />
    </InsightsSection>
  );
}
