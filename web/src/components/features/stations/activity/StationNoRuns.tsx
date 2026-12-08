import { Play } from 'lucide-react';

import { ATTENTION_TITLE } from '@/components/features/stations/activity/attention';
import { StationSearchability } from '@/components/features/stations/activity/StationSearchability';
import { TabSection } from '@/components/features/stations/TabSection';
import { CreateTaskLink } from '@/components/features/team/CreateTaskLink';
import { EmptyFrame } from '@/components/shared/EmptyFrame';
import { EmptyState } from '@/components/shared/EmptyState';
import { useStationSearchability } from '@/hooks/api/useStationSearchability';
import type { LineResponseDto, StationResponseDto } from '@/lib/api';
import { notFound } from '@/lib/error';
import { namedStationOf, targetStationOf } from '@/lib/insights';
import { failed } from '@/lib/query';
import { shownReasons } from '@/lib/station-searchability';

type StationNoRunsProps = {
  slug: string;
  teamId: string;
  line: LineResponseDto;
  station: StationResponseDto;
};

export function StationNoRuns({
  slug,
  teamId,
  line,
  station,
}: StationNoRunsProps) {
  const searchability = useStationSearchability(teamId, station.id);
  const needsAttention = failed(searchability)
    ? !notFound(searchability.error)
    : shownReasons(searchability.data).length > 0;

  return (
    <div className="flex flex-col gap-10">
      <EmptyFrame>
        <EmptyState
          icon={Play}
          title="No runs yet"
          action={<CreateTaskLink slug={slug} teamId={teamId} />}
        >
          This station runs when a task reaches it. Its runs, signals and
          canaries show here after the first runs.
        </EmptyState>
      </EmptyFrame>

      {needsAttention && (
        <TabSection title={ATTENTION_TITLE}>
          <StationSearchability
            searchability={searchability}
            slug={slug}
            teamId={teamId}
            targetStation={targetStationOf(namedStationOf(line, station))}
            mayCalibrate={false}
          />
        </TabSection>
      )}
    </div>
  );
}
