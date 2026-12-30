import { useState } from 'react';

import { AnswerReplay } from '@/components/features/stations/activity/AnswerReplay';
import { ATTENTION_TITLE } from '@/components/features/stations/activity/attention';
import { LastCalibration } from '@/components/features/stations/activity/LastCalibration';
import { StationFailureReasons } from '@/components/features/stations/activity/StationFailureReasons';
import { StationOpenWork } from '@/components/features/stations/activity/StationOpenWork';
import { StationSearchability } from '@/components/features/stations/activity/StationSearchability';
import { WorthImproving } from '@/components/features/stations/activity/WorthImproving';
import { ImproveStationLink } from '@/components/features/stations/ImproveStationLink';
import { TabSection } from '@/components/features/stations/TabSection';
import { useLineMaintenance } from '@/hooks/api/useMaintenance';
import { useStationCalibration } from '@/hooks/api/useStationCalibration';
import { useStationRunningReplays } from '@/hooks/api/useStationRunningReplays';
import { useStationSearchability } from '@/hooks/api/useStationSearchability';
import type { LineResponseDto, StationResponseDto } from '@/lib/api';
import { notFound } from '@/lib/error';
import { t } from '@/lib/i18n';
import {
  namedStationOf,
  signalPrompt,
  targetStationOf,
  worthImprovingNote,
} from '@/lib/insights';
import { failed } from '@/lib/query';
import { rangeOf } from '@/lib/range';
import type { ReplayedStation } from '@/lib/replay';
import {
  type ActivityPeriod,
  comparedPeriodOf,
  LIVE_CONFIG,
} from '@/lib/station';
import { notKnownHealthy } from '@/lib/station-open-work';
import { keepsSearchBack } from '@/lib/station-searchability';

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
  const [retrying, setRetrying] = useState(false);
  const maintenance = useLineMaintenance(at.teamId, line.id);
  const running = useStationRunningReplays(at.teamId, line.id, station.id);
  const calibration = useStationCalibration(at.teamId, station.id);
  const searchability = useStationSearchability(at.teamId, station.id);
  const searchBlocked = failed(searchability)
    ? !notFound(searchability.error)
    : keepsSearchBack(searchability.data);
  const targetStation = targetStationOf(namedStationOf(line, station));

  return (
    <TabSection
      title={ATTENTION_TITLE}
      description={worthImprovingNote(compared)}
      scope={period === LIVE_CONFIG ? rangeOf(compared).label : undefined}
    >
      <StationSearchability
        searchability={searchability}
        slug={at.slug}
        teamId={at.teamId}
        targetStation={targetStation}
        mayCalibrate={
          running.data !== undefined &&
          running.data.search === null &&
          running.data.calibration === null
        }
      />
      <StationOpenWork
        slug={at.slug}
        teamId={at.teamId}
        stationId={station.id}
        maintenance={maintenance.data}
        running={running.data}
        failed={failed(maintenance) || failed(running)}
        retrying={retrying}
        onRetry={() => {
          setRetrying(true);
          void Promise.allSettled([
            maintenance.refetch(),
            running.refetch(),
          ]).finally(() => setRetrying(false));
        }}
      />
      <LastCalibration running={running.data} />
      <AnswerReplay calibration={calibration} />
      <WorthImproving
        teamId={at.teamId}
        stationId={station.id}
        period={compared}
        othersOpen={
          searchBlocked ||
          notKnownHealthy(maintenance.data, running.data, station.id)
        }
        action={
          <ImproveStationLink
            slug={at.slug}
            teamId={at.teamId}
            targetStation={targetStation}
            label={t('stations.stationAttention.askAgent')}
          />
        }
        actionFor={(reading) => (
          <ImproveStationLink
            slug={at.slug}
            teamId={at.teamId}
            targetStation={targetStation}
            label={t('stations.stationAttention.askAgent')}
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
