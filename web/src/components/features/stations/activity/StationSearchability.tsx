import type { UseQueryResult } from '@tanstack/react-query';
import { CirclePause, Info, TriangleAlert } from 'lucide-react';

import {
  ATTENTION_ICON,
  AttentionRow,
} from '@/components/features/stations/activity/AttentionRow';
import {
  JudgeDraftLinks,
  ProposeJudgeDraft,
} from '@/components/features/stations/activity/JudgeDraft';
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
import { t } from '@/lib/i18n';
import { spentIn } from '@/lib/inbox';
import { offersDraft } from '@/lib/judge-draft';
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
        what={t('stations.stationSearchability.theStationsConfigSearchStatus')}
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
    [raise, judgeWait, paused, held].every((each) => each === null)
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
          detail={t(
            'stations.stationSearchability.searchesCalibrationsAndChecksWait',
          )}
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
          detail={t('stations.stationSearchability.spotlightLooksAgainOnceThe')}
        />
      )}
      {paused !== null && (
        <PausedCalibration
          paused={paused}
          teamId={teamId}
          stationId={targetStation.stationId}
        />
      )}
    </ul>
  );
}

// The station's calibration paused short of its budget, with a raise to propose when its ceiling is written.
function PausedCalibration({
  paused,
  teamId,
  stationId,
}: {
  paused: NonNullable<StationSearchabilityResponseDto['paused']>;
  teamId: string;
  stationId: string;
}) {
  return (
    <AttentionRow
      icon={
        <CirclePause
          aria-hidden
          className={cn(ATTENTION_ICON, 'text-amber-600 dark:text-amber-400')}
        />
      }
      title={paused.note}
      detail={paused.todo}
      action={
        paused.raise === null ? undefined : (
          <ProposeCeilingRaise
            teamId={teamId}
            stationId={stationId}
            raise={paused.raise}
          />
        )
      }
    />
  );
}

const retryLabel = (ceiling: { amount: number; currency: string }): string =>
  t('stations.stationSearchability.retryForAmount', {
    amount: spentIn(ceiling.amount, ceiling.currency),
  });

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
  // The drafted claims come first: a person takes them without a judge search (R11-P2-93, R11-P2-97).
  const draft = reason.draft;
  const propose =
    draft !== null && offersDraft(draft) ? (
      <ProposeJudgeDraft
        draft={draft}
        teamId={teamId}
        stationId={targetStation.stationId}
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
              ? t('stations.stationSearchability.configSearchCantRun')
              : t('stations.stationSearchability.configSearchNote')}{' '}
          </span>
          {reason.reason}
        </>
      }
      detail={reason.todo}
      links={
        draft !== null ? (
          <JudgeDraftLinks draft={draft} slug={slug} teamId={teamId} />
        ) : undefined
      }
      action={
        calibrate ? (
          <span className="flex shrink-0 items-start gap-2">
            {propose}
            <StartCalibration
              teamId={teamId}
              stationId={targetStation.stationId}
              {...(reason.retryCeiling
                ? { label: retryLabel(reason.retryCeiling) }
                : {})}
            />
            {improve}
          </span>
        ) : propose !== null ? (
          <span className="flex shrink-0 items-start gap-2">
            {propose}
            {improve}
          </span>
        ) : (
          (improve ?? undefined)
        )
      }
    />
  );
}
