import { ATTENTION_TITLE } from '@/components/features/stations/activity/attention';
import { StationFailureReasons } from '@/components/features/stations/activity/StationFailureReasons';
import { StationOpenWork } from '@/components/features/stations/activity/StationOpenWork';
import { WorthImproving } from '@/components/features/stations/activity/WorthImproving';
import { ImproveStationLink } from '@/components/features/stations/ImproveStationLink';
import { TabSection } from '@/components/features/stations/TabSection';
import { useLineMaintenance } from '@/hooks/api/useMaintenance';
import { useStationRunningReplays } from '@/hooks/api/useStationRunningReplays';
import type { LineResponseDto, StationResponseDto } from '@/lib/api';
import { signalPrompt, worthImprovingNote } from '@/lib/insights';
import { failed } from '@/lib/query';
import { rangeOf } from '@/lib/range';
import type { ReplayedStation } from '@/lib/replay';
import {
  type ActivityPeriod,
  comparedPeriodOf,
  LIVE_CONFIG,
} from '@/lib/station';
import { anythingOpen } from '@/lib/station-open-work';

type StationAttentionProps = {
  line: LineResponseDto;
  station: StationResponseDto;
  at: ReplayedStation;
  period: ActivityPeriod;
};

export function StationAttention({
  line,
  station,
  at,
  period,
}: StationAttentionProps) {
  const compared = comparedPeriodOf(period);
  const maintenance = useLineMaintenance(at.teamId, line.id);
  const running = useStationRunningReplays(at.teamId, line.id, station.id);
  const targetStation = {
    lineId: line.id,
    lineKey: line.key,
    lineName: line.name,
    stationId: station.id,
    stationKey: station.key,
    stationName: station.name,
  };

  return (
    <TabSection
      title={ATTENTION_TITLE}
      description={worthImprovingNote(compared)}
      scope={period === LIVE_CONFIG ? rangeOf(compared).label : undefined}
    >
      <StationOpenWork
        slug={at.slug}
        teamId={at.teamId}
        stationId={station.id}
        maintenance={maintenance.data}
        running={running.data}
        failed={failed(maintenance) || failed(running)}
        retrying={maintenance.isFetching || running.isFetching}
        onRetry={() => {
          void maintenance.refetch();
          void running.refetch();
        }}
      />
      <WorthImproving
        teamId={at.teamId}
        stationId={station.id}
        period={compared}
        othersOpen={anythingOpen(maintenance.data, running.data, station.id)}
        action={
          <ImproveStationLink
            slug={at.slug}
            teamId={at.teamId}
            targetStation={targetStation}
            label="Ask the agent"
          />
        }
        actionFor={(reading) => (
          <ImproveStationLink
            slug={at.slug}
            teamId={at.teamId}
            targetStation={targetStation}
            label="Ask the agent"
            prompt={signalPrompt(reading)}
          />
        )}
      />
      <StationFailureReasons
        slug={at.slug}
        teamId={at.teamId}
        lineId={line.id}
        stationId={station.id}
        period={period}
      />
    </TabSection>
  );
}
