import type { UseQueryResult } from '@tanstack/react-query';
import { CirclePause, Info, TriangleAlert } from 'lucide-react';

import {
  ATTENTION_ICON,
  AttentionRow,
} from '@/components/features/stations/activity/AttentionRow';
import { ProposeCeilingRaise } from '@/components/features/stations/activity/ProposeCeilingRaise';
import { StartCalibration } from '@/components/features/stations/activity/StartCalibration';
import { ImproveStationLink } from '@/components/features/stations/ImproveStationLink';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import type {
  NotSearchableResponseDto,
  StationSearchabilityResponseDto,
} from '@/lib/api';
import { RAISE_DETAIL, searchRaiseNote } from '@/lib/ceiling-raise';
import type { TargetStation } from '@/lib/chat';
import { notFound } from '@/lib/error';
import { spentIn } from '@/lib/inbox';
import { failed } from '@/lib/query';
import {
  asksForCalibration,
  promptOf,
  SEARCHABILITY_LABEL,
  shownReasons,
  warns,
} from '@/lib/station-searchability';
import { cn } from '@/lib/utils';

type SearchabilityQuery = Pick<
  UseQueryResult<StationSearchabilityResponseDto>,
  'data' | 'isPending' | 'errorUpdateCount' | 'isFetching' | 'refetch'
> & { error: unknown };

type StationSearchabilityProps = {
  searchability: SearchabilityQuery;
  slug: string;
  teamId: string;
  targetStation: TargetStation;
  // False while a search or calibration of the station runs, which measures it already.
  mayCalibrate: boolean;
};

export function StationSearchability({
  searchability,
  slug,
  teamId,
  targetStation,
  mayCalibrate,
}: StationSearchabilityProps) {
  if (failed(searchability)) {
    return notFound(searchability.error) ? null : (
      <CouldNotLoad
        what="The station’s config search status"
        retrying={searchability.isFetching}
        onRetry={() => void searchability.refetch()}
        className="py-2"
      />
    );
  }

  const reasons = shownReasons(searchability.data);
  const raise = searchability.data?.raise ?? null;
  const judgeWait = searchability.data?.judgeWait ?? null;
  const paused = searchability.data?.paused ?? null;
  const held = searchability.data?.judge.heldBecause ?? null;

  if (
    reasons.length === 0 &&
    raise === null &&
    judgeWait === null &&
    paused === null &&
    held === null
  ) {
    return null;
  }

  return (
    <ul
      aria-label={SEARCHABILITY_LABEL}
      className="flex flex-col gap-3 text-sm"
    >
      {held !== null && (
        <AttentionRow
          icon={
            <TriangleAlert
              aria-hidden
              className={cn(
                ATTENTION_ICON,
                'text-amber-600 dark:text-amber-400',
              )}
            />
          }
          title={held}
          detail="Searches, calibrations and checks wait until then."
        />
      )}
      {reasons.map((reason) => (
        <Reason
          key={reason.kind}
          reason={reason}
          slug={slug}
          teamId={teamId}
          targetStation={targetStation}
          calibrate={mayCalibrate && asksForCalibration(reason)}
        />
      ))}
      {raise !== null && (
        <AttentionRow
          icon={
            <TriangleAlert
              aria-hidden
              className={cn(
                ATTENTION_ICON,
                'text-amber-600 dark:text-amber-400',
              )}
            />
          }
          title={searchRaiseNote(raise)}
          detail={RAISE_DETAIL}
          action={
            <ProposeCeilingRaise
              teamId={teamId}
              stationId={targetStation.stationId}
              raise={raise}
            />
          }
        />
      )}
      {judgeWait !== null && (
        <AttentionRow
          icon={
            <TriangleAlert
              aria-hidden
              className={cn(
                ATTENTION_ICON,
                'text-amber-600 dark:text-amber-400',
              )}
            />
          }
          title={judgeWait.note}
          detail="Spotlight looks again once the line changes."
        />
      )}
      {paused !== null && (
        <AttentionRow
          icon={
            <CirclePause
              aria-hidden
              className={cn(
                ATTENTION_ICON,
                'text-amber-600 dark:text-amber-400',
              )}
            />
          }
          title={paused.note}
          detail={paused.todo}
          action={
            paused.raise === null ? undefined : (
              <ProposeCeilingRaise
                teamId={teamId}
                stationId={targetStation.stationId}
                raise={paused.raise}
              />
            )
          }
        />
      )}
    </ul>
  );
}

const retryLabel = (ceiling: { amount: number; currency: string }): string =>
  `Retry for ${spentIn(ceiling.amount, ceiling.currency)}`;

function Reason({
  reason,
  slug,
  teamId,
  targetStation,
  calibrate,
}: {
  reason: NotSearchableResponseDto;
  slug: string;
  teamId: string;
  targetStation: TargetStation;
  calibrate: boolean;
}) {
  const warning = warns(reason);
  const Icon = warning ? TriangleAlert : Info;
  const prompt = promptOf(reason);
  const improve =
    prompt !== null ? (
      <ImproveStationLink
        slug={slug}
        teamId={teamId}
        targetStation={targetStation}
        prompt={prompt}
      />
    ) : null;

  return (
    <AttentionRow
      icon={
        <Icon
          aria-hidden
          data-warning={warning}
          className={cn(
            ATTENTION_ICON,
            warning
              ? 'text-amber-600 dark:text-amber-400'
              : 'text-muted-foreground',
          )}
        />
      }
      title={
        <>
          <span className="sr-only">
            {reason.blocking
              ? 'Config search can’t run. '
              : 'Config search note. '}
          </span>
          {reason.reason}
        </>
      }
      detail={reason.todo}
      action={
        calibrate ? (
          <span className="flex shrink-0 items-start gap-2">
            <StartCalibration
              teamId={teamId}
              stationId={targetStation.stationId}
              {...(reason.retryCeiling
                ? { label: retryLabel(reason.retryCeiling) }
                : {})}
            />
            {improve}
          </span>
        ) : (
          (improve ?? undefined)
        )
      }
    />
  );
}
