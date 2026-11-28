import { SearchX } from 'lucide-react';

import { CorrectionList } from '@/components/features/maintenance/CorrectionList';
import { PatternCard } from '@/components/features/maintenance/PatternCard';
import { PatternCardSkeleton } from '@/components/features/maintenance/PatternCardSkeleton';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { EmptyState } from '@/components/shared/EmptyState';
import {
  useCorrectionPattern,
  useDecidePattern,
} from '@/hooks/api/useMaintenance';
import { notFound } from '@/lib/error';
import { failed, loading } from '@/lib/query';

type CorrectionPatternReviewProps = {
  slug: string;
  teamId: string;
  patternId: string;
};

export function CorrectionPatternReview({
  slug,
  teamId,
  patternId,
}: CorrectionPatternReviewProps) {
  const found = useCorrectionPattern(teamId, patternId);
  const decide = useDecidePattern();
  const detail = found.data;

  if (loading(found)) {
    return (
      <div role="status" aria-label="Loading the pattern">
        <PatternCardSkeleton title="w-80" />
      </div>
    );
  }

  if (failed(found) && !notFound(found.error)) {
    return (
      <CouldNotLoad
        what="The pattern"
        retrying={found.isFetching}
        onRetry={() => void found.refetch()}
      />
    );
  }

  if (!detail) {
    return (
      <EmptyState
        icon={SearchX}
        title="This pattern is gone"
        className="mx-auto mt-16"
      >
        The team or the line it was seen on no longer exists.
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {decide.isError && (
        <p role="alert" className="text-destructive text-sm">
          {decide.error.message}
        </p>
      )}
      <PatternCard
        slug={slug}
        teamId={teamId}
        pattern={detail.pattern}
        full={false}
        pending={decide.isPending}
        onDecide={(decision) =>
          decide.mutate({ slug, teamId, patternId, decision })
        }
      >
        <CorrectionList
          slug={slug}
          teamId={teamId}
          corrections={detail.corrections}
        />
      </PatternCard>
    </div>
  );
}
