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
import { t } from '@/lib/i18n';
import { FIGURE, type NestedHeading, SPREAD } from '@/lib/nested-table';
import { failed, loading } from '@/lib/query';
import { cn } from '@/lib/utils';

const CANARY_TITLE = t('stations.stationCanary.canary');

const CANARY_NOTE = t('stations.stationCanary.anApprovedConfigPullRequest');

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
          label={t('stations.stationCanary.loadingTheStationsCanary')}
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
            {t('stations.stationCanary.pullRequestNumber', {
              number: pullRequest.number,
            })}
            <ArrowUpRight aria-hidden className="size-3 shrink-0" />
          </a>
        )
      }
    >
      {failed(canaries) ? (
        <div className="flex justify-center py-10">
          <MembersOnlyOrCouldNotLoad
            membersOnly={t('stations.stationCanary.onlyTeamMembersCanSee')}
            what={t('stations.stationCanary.theStationsCanary')}
            query={canaries}
          />
        </div>
      ) : latest ? (
        <CanaryReading teamId={teamId} canary={latest} />
      ) : (
        <p className="text-muted-foreground text-sm">
          {t('stations.stationCanary.noCanaryHasRunHere')}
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
            {t('stations.stationCanary.settledRuns', {
              variant: canary.variant.settled,
              live: canary.live.settled,
            })}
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
    {
      label: t('stations.stationCanary.guard'),
      indent: 'edge',
      size: 'minmax(12rem,2fr)',
    },
    {
      label: t('stations.stationCanary.newConfig'),
      numeric: true,
      size: FIGURE,
    },
    { label: t('stations.stationCanary.live'), numeric: true, size: FIGURE },
    {
      label: t('stations.stationCanary.change'),
      numeric: true,
      tooltip: changeNote(canary),
      size: FIGURE,
    },
    { label: result, size: SPREAD },
  ];

  return (
    <div className="-mx-2">
      <NestedTable
        label={t('stations.stationCanary.guards')}
        headings={headings}
        compact
      >
        {canary.guards.map((guard) => (
          <li key={guard.guard} className={cn(TABLE_ROW, ROW_DIVIDER)}>
            <span className={cn(LEAD_CELL, EDGE_INDENT, 'text-foreground')}>
              {guardLabel(guard, canary.patternFrom)}
            </span>
            <NestedCell heading={t('stations.stationCanary.newConfig')}>
              {rateOf(guard.variant)}
            </NestedCell>
            <NestedCell heading={t('stations.stationCanary.live')}>
              {rateOf(guard.live)}
            </NestedCell>
            <NestedCell heading={t('stations.stationCanary.change')} strong>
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
      label={t('stations.stationCanary.stop')}
      pendingLabel={t('stations.stationCanary.stopping')}
      pending={stopping.isPending}
      title={t('stations.stationCanary.stopTheCanary')}
      body={t('stations.stationCanary.itsTasksGoBackTo')}
      confirmLabel={t('stations.stationCanary.stopCanary')}
      onConfirm={() => stopping.mutate({ teamId, canaryId })}
      failure={
        stopping.isError
          ? t('stations.stationCanary.couldNotStopTheCanary', {
              error: messageOf(stopping.error),
            })
          : null
      }
    />
  );
}
