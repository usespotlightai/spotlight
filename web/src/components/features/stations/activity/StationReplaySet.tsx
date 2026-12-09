import { useState } from 'react';
import { Link } from 'react-router';

import { TabSection } from '@/components/features/stations/TabSection';
import { MembersOnlyOrCouldNotLoad } from '@/components/features/team/MembersOnlyOrCouldNotLoad';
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
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { useDropReplaySetEntry, useReplaySet } from '@/hooks/api/useReplaySet';
import type { ReplaySetEntryResponseDto } from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import { messageOf, notFound } from '@/lib/error';
import { type NestedHeading, SPREAD } from '@/lib/nested-table';
import { failed, loading } from '@/lib/query';
import { runPath } from '@/lib/run';
import { cn } from '@/lib/utils';

const REPLAY_SET_TITLE = 'Replay set';

const REPLAY_SET_NOTE =
  'The accepted runs that searches and calibrations of this station replay.';

const HEADINGS: readonly NestedHeading[] = [
  { label: 'Run', indent: 'edge', size: 'minmax(12rem,2fr)' },
  { label: 'Ended', numeric: false, size: SPREAD },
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
          label="Loading the station’s replay set"
          className="flex flex-col gap-2 text-sm"
        >
          <SkeletonLine className="w-2/5" />
          <SkeletonLine className="w-3/5" />
        </LoadingStatus>
      ) : failed(set) ? (
        <div className="flex justify-center py-10">
          <MembersOnlyOrCouldNotLoad
            membersOnly="Only team members can see this station’s replay set"
            what="The station’s replay set"
            query={set}
          />
        </div>
      ) : (set.data?.entries ?? []).length === 0 ? (
        <p className="text-muted-foreground text-sm">
          The replay set has no runs yet.
        </p>
      ) : (
        <div className="-mx-2">
          <NestedTable
            label={REPLAY_SET_TITLE}
            headings={HEADINGS}
            trailing
            compact
          >
            {(set.data?.entries ?? []).map((entry) => (
              <li key={entry.runId} className={cn(TABLE_ROW, ROW_DIVIDER)}>
                <span className={cn(LEAD_CELL, EDGE_INDENT, 'min-w-0')}>
                  <Link
                    to={runPath(slug, teamId, entry.runId)}
                    className="truncate text-foreground hover:underline"
                  >
                    {entry.title ?? entry.runId}
                  </Link>
                </span>
                <NestedCell heading="Ended" numeric={false}>
                  {endedOn(entry.endedAt)}
                </NestedCell>
                <span className="col-span-full flex justify-end @4xl:col-span-1 @lg:group-data-compact/nested:col-span-1">
                  <DropEntry
                    teamId={teamId}
                    stationId={stationId}
                    entry={entry}
                  />
                </span>
              </li>
            ))}
          </NestedTable>
        </div>
      )}
    </TabSection>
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
  const [open, setOpen] = useState(false);
  const dropping = useDropReplaySetEntry();

  const drop = () => {
    setOpen(false);
    dropping.mutate({ teamId, stationId, runId: entry.runId });
  };

  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              disabled={dropping.isPending}
              aria-label={`Drop ${entry.title ?? entry.runId} from the replay set`}
            >
              {dropping.isPending ? 'Dropping…' : 'Drop'}
            </Button>
          }
        />
        <PopoverContent
          align="end"
          className="flex w-[min(20rem,calc(100vw-2rem))] flex-col gap-3 p-3"
        >
          <div className="flex flex-col gap-0.5">
            <h2 className="font-medium text-foreground text-sm">
              Drop this run from the replay set?
            </h2>
            <p className="text-muted-foreground text-xs">
              The set never takes it back and takes in the next eligible run.
            </p>
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" size="sm" onClick={drop}>
              Drop run
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      {dropping.isError && (
        <p
          role="alert"
          className="max-w-xs text-right text-destructive text-xs"
        >
          Could not drop the run. {messageOf(dropping.error)}
        </p>
      )}
    </div>
  );
}
