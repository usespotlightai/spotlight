import type { UseQueryResult } from '@tanstack/react-query';
import { Info, TriangleAlert } from 'lucide-react';

import {
  ATTENTION_ICON,
  AttentionRow,
} from '@/components/features/stations/activity/AttentionRow';
import { ImproveStationLink } from '@/components/features/stations/ImproveStationLink';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import type {
  NotSearchableResponseDto,
  StationSearchabilityResponseDto,
} from '@/lib/api';
import type { TargetStation } from '@/lib/chat';
import { notFound } from '@/lib/error';
import { failed } from '@/lib/query';
import {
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
};

export function StationSearchability({
  searchability,
  slug,
  teamId,
  targetStation,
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

  if (reasons.length === 0) {
    return null;
  }

  return (
    <ul
      aria-label={SEARCHABILITY_LABEL}
      className="flex flex-col gap-3 text-sm"
    >
      {reasons.map((reason) => (
        <Reason
          key={reason.kind}
          reason={reason}
          slug={slug}
          teamId={teamId}
          targetStation={targetStation}
        />
      ))}
    </ul>
  );
}

function Reason({
  reason,
  slug,
  teamId,
  targetStation,
}: {
  reason: NotSearchableResponseDto;
  slug: string;
  teamId: string;
  targetStation: TargetStation;
}) {
  const warning = warns(reason);
  const Icon = warning ? TriangleAlert : Info;
  const prompt = promptOf(reason);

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
        prompt !== null ? (
          <ImproveStationLink
            slug={slug}
            teamId={teamId}
            targetStation={targetStation}
            prompt={prompt}
          />
        ) : undefined
      }
    />
  );
}
