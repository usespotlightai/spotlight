import { StationActivitySkeleton } from '@/components/features/stations/activity/StationActivitySkeleton';
import { StationConfigSkeleton } from '@/components/features/stations/config/StationConfigSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import type { LineResponseDto, StationResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import type { StationTab } from '@/lib/station';

type StationTabSkeletonProps = {
  tab: StationTab;
  line?: LineResponseDto;
  station?: StationResponseDto;
};

export function StationTabSkeleton({
  tab,
  line,
  station,
}: StationTabSkeletonProps) {
  return (
    <LoadingStatus
      label={
        tab === 'config'
          ? t('stations.stationTabSkeleton.loadingTheConfigTab')
          : t('stations.stationTabSkeleton.loadingTheActivityTab')
      }
    >
      {tab === 'config' ? (
        <StationConfigSkeleton line={line} station={station} />
      ) : (
        <StationActivitySkeleton />
      )}
    </LoadingStatus>
  );
}
