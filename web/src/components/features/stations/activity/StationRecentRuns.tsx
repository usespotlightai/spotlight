import { Play } from 'lucide-react';

import { RecentRunsSkeleton } from '@/components/features/stations/activity/RecentRunsSkeleton';
import { OutcomeRow } from '@/components/features/stations/outcomes/OutcomeRow';
import { TabSection } from '@/components/features/stations/TabSection';
import { MembersOnlyOrCouldNotLoad } from '@/components/features/team/MembersOnlyOrCouldNotLoad';
import { EmptyFrame } from '@/components/shared/EmptyFrame';
import { EmptyState } from '@/components/shared/EmptyState';
import { NestedTable } from '@/components/shared/nested-table/NestedTable';
import { SectionLink } from '@/components/shared/SectionLink';
import { useStationInsights } from '@/hooks/api/useStationInsights';
import { DEFAULT_PERIOD, insightsPath } from '@/lib/insights';
import { failed, loading } from '@/lib/query';
import { runPath } from '@/lib/run';
import { type ActivityPeriod, LIVE_CONFIG } from '@/lib/station';
import {
  hasRuns,
  onPreviousConfig,
  PREVIOUS_CONFIG,
  RECENT_RUN_HEADINGS,
  RECENT_RUNS_TITLE,
  recentRuns,
} from '@/lib/station-insights';

const SHOWN = 8;

type StationRecentRunsProps = {
  slug: string;
  teamId: string;
  lineId: string;
  stationId: string;
  period: ActivityPeriod;
};

export function StationRecentRuns({
  slug,
  teamId,
  lineId,
  stationId,
  period,
}: StationRecentRunsProps) {
  const outcomes = useStationInsights(teamId, lineId, stationId);
  const groups = outcomes.data?.groups ?? [];
  const runs = recentRuns(groups, SHOWN);
  const ran = hasRuns(groups);
  const all = insightsPath(slug, teamId, {
    tab: 'traces',
    period: DEFAULT_PERIOD,
    filter: { stationId },
    page: 1,
  });

  if (loading(outcomes)) {
    return <RecentRunsSkeleton />;
  }

  return (
    <TabSection
      title={RECENT_RUNS_TITLE}
      scope={
        onPreviousConfig(outcomes.data)
          ? PREVIOUS_CONFIG
          : period === LIVE_CONFIG
            ? undefined
            : 'Live config'
      }
      action={ran && <SectionLink to={all}>All runs</SectionLink>}
    >
      {failed(outcomes) ? (
        <div className="flex justify-center py-10">
          <MembersOnlyOrCouldNotLoad
            membersOnly="Only team members can see this station’s runs"
            what="The station’s runs"
            query={outcomes}
          />
        </div>
      ) : runs.length === 0 ? (
        <EmptyFrame>
          <EmptyState icon={Play} title="No runs on this config yet">
            {ran && 'Runs on earlier configs are under All runs.'}
          </EmptyState>
        </EmptyFrame>
      ) : (
        <div className="-mx-2">
          <NestedTable
            label={RECENT_RUNS_TITLE}
            headings={RECENT_RUN_HEADINGS}
            compact
          >
            {runs.map((run) => (
              <OutcomeRow
                key={run.runId}
                run={run}
                to={runPath(slug, teamId, run.runId)}
              />
            ))}
          </NestedTable>
        </div>
      )}
    </TabSection>
  );
}
