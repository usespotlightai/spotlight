import { useSearchParams } from 'react-router';

import { StationAttention } from '@/components/features/stations/activity/StationAttention';
import { StationCanary } from '@/components/features/stations/activity/StationCanary';
import { StationNoRuns } from '@/components/features/stations/activity/StationNoRuns';
import { StationRecentRuns } from '@/components/features/stations/activity/StationRecentRuns';
import { StationReplaySet } from '@/components/features/stations/activity/StationReplaySet';
import { StationSummary } from '@/components/features/stations/activity/StationSummary';
import { useStationInsights } from '@/hooks/api/useStationInsights';
import type { LineResponseDto, StationResponseDto } from '@/lib/api';
import { activityPeriodOf } from '@/lib/station';
import { neverRan } from '@/lib/station-insights';

export const ACTIVITY_LAYOUT = 'flex flex-col gap-10 pt-3';

type StationActivityProps = {
  slug: string;
  teamId: string;
  line: LineResponseDto;
  station: StationResponseDto;
};

export function StationActivity({
  slug,
  teamId,
  line,
  station,
}: StationActivityProps) {
  const [params] = useSearchParams();
  const period = activityPeriodOf(params);
  const at = { slug, teamId, lineId: line.id, stationId: station.id };
  const outcomes = useStationInsights(teamId, line.id, station.id);

  if (neverRan(outcomes.data)) {
    return (
      <div className={ACTIVITY_LAYOUT}>
        <StationNoRuns
          slug={slug}
          teamId={teamId}
          line={line}
          station={station}
        />
      </div>
    );
  }

  return (
    <div className={ACTIVITY_LAYOUT}>
      <StationSummary {...at} ends={station.ends} period={period} />
      <StationAttention line={line} station={station} at={at} period={period} />
      <StationCanary teamId={teamId} stationId={station.id} />
      <StationRecentRuns {...at} period={period} />
      <StationReplaySet slug={slug} teamId={teamId} stationId={station.id} />
    </div>
  );
}
