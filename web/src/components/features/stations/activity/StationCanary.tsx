import {
  ArrowUpRight,
  Bird,
  CircleCheck,
  CircleDashed,
  CircleSlash,
  CircleX,
} from 'lucide-react';
import { useState } from 'react';

import { TabSection } from '@/components/features/stations/TabSection';
import { MembersOnlyOrCouldNotLoad } from '@/components/features/team/MembersOnlyOrCouldNotLoad';
import { EmptyState } from '@/components/shared/EmptyState';
import {
  EDGE_INDENT,
  LEAD_CELL,
  ROW_DIVIDER,
  TABLE_ROW,
} from '@/components/shared/nested-table/nested-rows';
import { NestedCell } from '@/components/shared/nested-table/NestedCell';
import { NestedTable } from '@/components/shared/nested-table/NestedTable';
import { TONE_INK } from '@/components/shared/outcome-tones';
import { SECTION_LINK } from '@/components/shared/section-link';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { useCanaries } from '@/hooks/api/useCanaries';
import { useStopCanary } from '@/hooks/api/useStopCanary';
import type { CanaryResponseDto } from '@/lib/api';
import {
  canaryTerms,
  canaryVerdict,
  changeNote,
  guardLabel,
  latestCanaryOf,
  rateOf,
  signedPoints,
  spendLine,
  standingHeading,
  standingLabel,
} from '@/lib/canary';
import { messageOf } from '@/lib/error';
import { FIGURE, type NestedHeading, SPREAD } from '@/lib/nested-table';
import { failed, loading } from '@/lib/query';
import { cn } from '@/lib/utils';

const CANARY_TITLE = 'Canary';

const CANARY_NOTE =
  'An approved config pull request runs on a share of this station’s tasks before it merges, and is compared with live. A person starts it by approving the pull request on GitHub, or through the API.';

const STATE_ICONS = {
  running: { icon: CircleDashed, ink: TONE_INK.quiet },
  passed: { icon: CircleCheck, ink: TONE_INK.done },
  failed: { icon: CircleX, ink: TONE_INK.failed },
  inconclusive: { icon: CircleSlash, ink: TONE_INK.quiet },
  stopped: { icon: CircleSlash, ink: TONE_INK.quiet },
} as const;

type StationCanaryProps = {
  teamId: string;
  stationId: string;
};

export function StationCanary({ teamId, stationId }: StationCanaryProps) {
  const canaries = useCanaries(teamId);

  if (loading(canaries)) {
    return (
      <TabSection title={CANARY_TITLE} description={CANARY_NOTE}>
        <LoadingStatus
          label="Loading the station’s canary"
          className="flex flex-col gap-2 text-sm"
        >
          <SkeletonLine className="w-2/5" />
          <SkeletonLine className="w-3/5" />
        </LoadingStatus>
      </TabSection>
    );
  }

  const latest = latestCanaryOf(canaries.data ?? [], stationId);
  const pullRequest = latest?.pullRequest ?? null;

  return (
    <TabSection
      title={CANARY_TITLE}
      description={CANARY_NOTE}
      action={
        pullRequest && (
          <a
            href={pullRequest.url}
            target="_blank"
            rel="noopener noreferrer"
            className={SECTION_LINK}
          >
            Pull request #{pullRequest.number}
            <ArrowUpRight aria-hidden className="size-3 shrink-0" />
          </a>
        )
      }
    >
      {failed(canaries) ? (
        <div className="flex justify-center py-10">
          <MembersOnlyOrCouldNotLoad
            membersOnly="Only team members can see this station’s canary"
            what="The station’s canary"
            query={canaries}
          />
        </div>
      ) : latest ? (
        <CanaryReading teamId={teamId} canary={latest} />
      ) : (
        <div className="flex justify-center py-10">
          <EmptyState icon={Bird} title="No canary yet">
            A canary runs here once a person approves a config pull request for
            this station.
          </EmptyState>
        </div>
      )}
    </TabSection>
  );
}

function CanaryReading({
  teamId,
  canary,
}: {
  teamId: string;
  canary: CanaryResponseDto;
}) {
  const verdict = canaryVerdict(canary);
  const spend = spendLine(canary);
  const { icon: Icon, ink } = STATE_ICONS[canary.state];

  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2">
          <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', ink)} />
          <div className="flex min-w-0 flex-col">
            <p className="font-medium text-foreground">{verdict.headline}</p>
            {verdict.detail !== '' && (
              <p className="text-muted-foreground">{verdict.detail}</p>
            )}
          </div>
        </div>
        {canary.state === 'running' && (
          <StopCanary teamId={teamId} canaryId={canary.canaryId} />
        )}
      </div>

      {canary.guards.length > 0 ? (
        <GuardTable canary={canary} />
      ) : (
        canary.variant &&
        canary.live && (
          <p className="text-muted-foreground">
            Settled runs: {canary.variant.settled} on the new config,{' '}
            {canary.live.settled} on live.
          </p>
        )
      )}

      <div className="flex flex-col gap-1 text-muted-foreground">
        {spend !== null && <p>{spend}</p>}
        <p>{canaryTerms(canary)}</p>
      </div>
    </div>
  );
}

function GuardTable({ canary }: { canary: CanaryResponseDto }) {
  const result = standingHeading(canary);
  const headings: readonly NestedHeading[] = [
    { label: 'Guard', indent: 'edge', size: 'minmax(12rem,2fr)' },
    { label: 'New config', numeric: true, size: FIGURE },
    { label: 'Live', numeric: true, size: FIGURE },
    {
      label: 'Change',
      numeric: true,
      tooltip: changeNote(canary),
      size: FIGURE,
    },
    { label: result, size: SPREAD },
  ];

  return (
    <div className="-mx-2">
      <NestedTable label="Guards" headings={headings} compact>
        {canary.guards.map((guard) => (
          <li key={guard.guard} className={cn(TABLE_ROW, ROW_DIVIDER)}>
            <span className={cn(LEAD_CELL, EDGE_INDENT, 'text-foreground')}>
              {guardLabel(guard, canary.patternFrom)}
            </span>
            <NestedCell heading="New config">
              {rateOf(guard.variant)}
            </NestedCell>
            <NestedCell heading="Live">{rateOf(guard.live)}</NestedCell>
            <NestedCell heading="Change" strong>
              {signedPoints(guard.difference)}
            </NestedCell>
            <NestedCell heading={result} numeric={false} strong>
              {standingLabel(guard, canary)}
            </NestedCell>
          </li>
        ))}
      </NestedTable>
    </div>
  );
}

function StopCanary({
  teamId,
  canaryId,
}: {
  teamId: string;
  canaryId: string;
}) {
  const [open, setOpen] = useState(false);
  const stopping = useStopCanary();

  const stop = () => {
    setOpen(false);
    stopping.mutate({ teamId, canaryId });
  };

  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button variant="outline" size="sm" disabled={stopping.isPending}>
              {stopping.isPending ? 'Stopping…' : 'Stop'}
            </Button>
          }
        />
        <PopoverContent
          align="end"
          className="flex w-[min(20rem,calc(100vw-2rem))] flex-col gap-3 p-3"
        >
          <div className="flex flex-col gap-0.5">
            <h2 className="font-medium text-foreground text-sm">
              Stop the canary?
            </h2>
            <p className="text-muted-foreground text-xs">
              Its tasks go back to the live config. To run it again, approve the
              pull request again.
            </p>
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" size="sm" onClick={stop}>
              Stop canary
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      {stopping.isError && (
        <p
          role="alert"
          className="max-w-xs text-right text-destructive text-xs"
        >
          Could not stop the canary. {messageOf(stopping.error)}
        </p>
      )}
    </div>
  );
}
