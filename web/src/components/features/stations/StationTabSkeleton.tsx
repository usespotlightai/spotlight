import { StationActivitySkeleton } from '@/components/features/stations/activity/StationActivitySkeleton';
import { StationConfigSkeleton } from '@/components/features/stations/config/StationConfigSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import type { LineResponseDto, StationResponseDto } from '@/lib/api';
import { STATION_TABS, type StationTab } from '@/lib/station';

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
  const label = STATION_TABS.find((each) => each.id === tab)?.label ?? '';

  return (
    <LoadingStatus label={`Loading the ${label.toLowerCase()} tab`}>
      {tab === 'config' ? (
        <StationConfigSkeleton line={line} station={station} />
      ) : (
        <StationActivitySkeleton />
      )}
    </LoadingStatus>
  );
}
