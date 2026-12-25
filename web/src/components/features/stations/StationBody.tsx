import { StationActivity } from '@/components/features/stations/activity/StationActivity';
import { StationConfig } from '@/components/features/stations/config/StationConfig';
import type { LineResponseDto, StationResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import type { StationTab } from '@/lib/station';

const ENDS = {
  backlog: t('stations.stationBody.tasksWaitHereUntilSomeone'),
  completed: t('stations.stationBody.tasksLandHereWhenThe'),
};

type StationBodyProps = {
  slug: string;
  teamId: string;
  line: LineResponseDto;
  station: StationResponseDto;
  tab: StationTab;
};

export function StationBody({
  slug,
  teamId,
  line,
  station,
  tab,
}: StationBodyProps) {
  if (station.kind !== 'work') {
    return (
      <p className="text-muted-foreground text-sm leading-6">
        {ENDS[station.kind]}
      </p>
    );
  }

  return tab === 'config' ? (
    <StationConfig teamId={teamId} line={line} station={station} />
  ) : (
    <StationActivity
      slug={slug}
      teamId={teamId}
      line={line}
      station={station}
    />
  );
}
