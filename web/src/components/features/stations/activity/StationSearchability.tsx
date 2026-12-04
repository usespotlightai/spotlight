import { Info, TriangleAlert } from 'lucide-react';

import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { useStationSearchability } from '@/hooks/api/useStationSearchability';
import type { NotSearchableResponseDto } from '@/lib/api';
import { notFound } from '@/lib/error';
import { failed } from '@/lib/query';
import { cn } from '@/lib/utils';

type StationSearchabilityProps = {
  teamId: string;
  stationId: string;
};

// Nothing while loading, like the open work beside it; a 404 means the station has no live config to search yet.
export function StationSearchability({
  teamId,
  stationId,
}: StationSearchabilityProps) {
  const searchability = useStationSearchability(teamId, stationId);

  if (failed(searchability)) {
    return notFound(searchability.error) ? null : (
      <CouldNotLoad
        what="Whether searches can run here"
        retrying={searchability.isFetching}
        onRetry={() => void searchability.refetch()}
        className="py-2"
      />
    );
  }

  const reasons = searchability.data?.reasons ?? [];

  if (reasons.length === 0) {
    return null;
  }

  return (
    <ul
      aria-label="Why searches can’t run or tell less apart"
      className="flex flex-col gap-2 text-sm leading-6"
    >
      {[...reasons]
        .sort((a, b) => Number(b.blocking) - Number(a.blocking))
        .map((reason) => (
          <Reason key={reason.kind} reason={reason} />
        ))}
    </ul>
  );
}

function Reason({ reason }: { reason: NotSearchableResponseDto }) {
  const Icon = reason.blocking ? TriangleAlert : Info;

  return (
    <li
      data-blocking={reason.blocking}
      className={cn(
        'flex items-start gap-2',
        reason.blocking ? 'text-foreground' : 'text-muted-foreground',
      )}
    >
      <Icon
        aria-hidden
        className={cn(
          'mt-1 size-3.5 shrink-0',
          reason.blocking
            ? 'text-amber-600 dark:text-amber-400'
            : 'text-muted-foreground',
        )}
      />
      <p className="min-w-0 break-words">{reason.says}</p>
    </li>
  );
}
