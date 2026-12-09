import {
  ArrowUpRight,
  CircleCheck,
  CircleDashed,
  CircleSlash,
  CircleX,
} from 'lucide-react';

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
import { TONE_INK } from '@/components/shared/outcome-tones';
import { SECTION_LINK } from '@/components/shared/section-link';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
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
        <p className="text-muted-foreground text-sm">
          No canary has run here. A canary starts when a person approves a
          config pull request for this station.
        </p>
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
  const stopping = useStopCanary();

  return (
    <ConfirmPopover
      label="Stop"
      pendingLabel="Stopping…"
      pending={stopping.isPending}
      title="Stop the canary?"
      body="Its tasks go back to the live config. To run it again, approve the pull request again."
      confirmLabel="Stop canary"
      onConfirm={() => stopping.mutate({ teamId, canaryId })}
      failure={
        stopping.isError
          ? `Could not stop the canary. ${messageOf(stopping.error)}`
          : null
      }
    />
  );
}
