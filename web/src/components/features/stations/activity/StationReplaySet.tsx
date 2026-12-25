import { Link } from 'react-router';

import { TabSection } from '@/components/features/stations/TabSection';
import { MembersOnlyOrCouldNotLoad } from '@/components/features/team/MembersOnlyOrCouldNotLoad';
import { ConfirmPopover } from '@/components/shared/ConfirmPopover';
import {
  EDGE_INDENT,
  LEAD_CELL,
  ROW_DIVIDER,
  TABLE_ROW,
} from '@/components/shared/nested-table/nested-rows';
import { NestedCell } from '@/components/shared/nested-table/NestedCell';
import { NestedTable } from '@/components/shared/nested-table/NestedTable';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { useDropReplaySetEntry, useReplaySet } from '@/hooks/api/useReplaySet';
import type { ReplaySetEntryResponseDto } from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import { messageOf, notFound } from '@/lib/error';
import { t } from '@/lib/i18n';
import { type NestedHeading, SPREAD } from '@/lib/nested-table';
import { failed, loading } from '@/lib/query';
import { runPath } from '@/lib/run';
import { cn } from '@/lib/utils';

const REPLAY_SET_TITLE = t('stations.stationReplaySet.replaySet');

const REPLAY_SET_NOTE = t(
  'stations.stationReplaySet.theAcceptedRunsThatSearches',
);

const REFRESH_FAILING = t(
  'stations.stationReplaySet.spotlightCouldntRefreshTheReplay',
);

const HEADINGS: readonly NestedHeading[] = [
  {
    label: t('stations.stationReplaySet.run'),
    indent: 'edge',
    size: 'minmax(12rem,2fr)',
  },
  { label: t('stations.stationReplaySet.ended'), numeric: false, size: SPREAD },
];

const endedOn = (at: string): string =>
  formatDate(new Date(at), { month: 'short', day: 'numeric', year: 'numeric' });

type StationReplaySetProps = {
  slug: string;
  teamId: string;
  stationId: string;
};

export function StationReplaySet({
  slug,
  teamId,
  stationId,
}: StationReplaySetProps) {
  const set = useReplaySet(teamId, stationId);

  if (failed(set) && notFound(set.error)) {
    return null;
  }

  return (
    <TabSection title={REPLAY_SET_TITLE} description={REPLAY_SET_NOTE}>
      {loading(set) ? (
        <LoadingStatus
          label={t('stations.stationReplaySet.loadingTheStationsReplaySet')}
          className="flex flex-col gap-2 text-sm"
        >
          <SkeletonLine className="w-2/5" />
          <SkeletonLine className="w-3/5" />
        </LoadingStatus>
      ) : failed(set) ? (
        <div className="flex justify-center py-10">
          <MembersOnlyOrCouldNotLoad
            membersOnly={t('stations.stationReplaySet.onlyTeamMembersCanSee')}
            what={t('stations.stationReplaySet.theStationsReplaySet')}
            query={set}
          />
        </div>
      ) : (
        <>
          {(set.data?.refreshRetryAt ?? null) !== null ? (
            <p role="status" className="text-muted-foreground text-sm">
              {REFRESH_FAILING}
            </p>
          ) : null}
          <ReplaySetRuns
            slug={slug}
            teamId={teamId}
            stationId={stationId}
            entries={set.data?.entries ?? []}
          />
        </>
      )}
    </TabSection>
  );
}

function ReplaySetRuns({
  slug,
  teamId,
  stationId,
  entries,
}: StationReplaySetProps & {
  entries: readonly ReplaySetEntryResponseDto[];
}) {
  return entries.length === 0 ? (
    <p className="text-muted-foreground text-sm">
      {t('stations.stationReplaySet.theReplaySetHasNo')}
    </p>
  ) : (
    <div className="-mx-2">
      <NestedTable
        label={REPLAY_SET_TITLE}
        headings={HEADINGS}
        trailing
        compact
      >
        {entries.map((entry) => (
          <li key={entry.runId} className={cn(TABLE_ROW, ROW_DIVIDER)}>
            <span className={cn(LEAD_CELL, EDGE_INDENT, 'min-w-0')}>
              <Link
                to={runPath(slug, teamId, entry.runId)}
                className="truncate text-foreground hover:underline"
              >
                {entry.title ?? entry.runId}
              </Link>
            </span>
            <NestedCell
              heading={t('stations.stationReplaySet.ended')}
              numeric={false}
            >
              {endedOn(entry.endedAt)}
            </NestedCell>
            <span className="col-span-full flex justify-end @4xl:col-span-1 @lg:group-data-compact/nested:col-span-1">
              <DropEntry teamId={teamId} stationId={stationId} entry={entry} />
            </span>
          </li>
        ))}
      </NestedTable>
    </div>
  );
}

function DropEntry({
  teamId,
  stationId,
  entry,
}: {
  teamId: string;
  stationId: string;
  entry: ReplaySetEntryResponseDto;
}) {
  const dropping = useDropReplaySetEntry();

  return (
    <ConfirmPopover
      label={t('stations.stationReplaySet.drop')}
      pendingLabel={t('stations.stationReplaySet.dropping')}
      pending={dropping.isPending}
      triggerVariant="ghost"
      triggerAriaLabel={t('stations.stationReplaySet.dropValueFromTheReplay', {
        value: entry.title ?? entry.runId,
      })}
      title={t('stations.stationReplaySet.dropThisRunFromThe')}
      body={t('stations.stationReplaySet.theSetNeverTakesIt')}
      confirmLabel={t('stations.stationReplaySet.dropRun')}
      onConfirm={() =>
        dropping.mutate({ teamId, stationId, runId: entry.runId })
      }
      failure={
        dropping.isError
          ? t('stations.stationReplaySet.couldNotDropTheRun', {
              error: messageOf(dropping.error),
            })
          : null
      }
    />
  );
}
