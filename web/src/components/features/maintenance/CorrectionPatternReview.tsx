import { SearchX } from 'lucide-react';
import type { ReactNode } from 'react';

import { CorrectionList } from '@/components/features/maintenance/CorrectionList';
import { CorrectionPatternSkeleton } from '@/components/features/maintenance/CorrectionPatternSkeleton';
import { PatternDecision } from '@/components/features/maintenance/PatternDecision';
import { PatternFacts } from '@/components/features/maintenance/PatternFacts';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { EmptyState } from '@/components/shared/EmptyState';
import { PageTitle } from '@/components/shared/PageTitle';
import {
  useCorrectionPattern,
  useDecidePattern,
} from '@/hooks/api/useMaintenance';
import { notFound } from '@/lib/error';
import { filingBlockOf } from '@/lib/maintenance';
import { failed, loading } from '@/lib/query';

type CorrectionPatternReviewProps = {
  slug: string;
  teamId: string;
  patternId: string;
  titled?: boolean;
  children?: ReactNode;
};

export function CorrectionPatternReview({
  slug,
  teamId,
  patternId,
  titled = false,
  children,
}: CorrectionPatternReviewProps) {
  const found = useCorrectionPattern(teamId, patternId);
  const decide = useDecidePattern();
  const detail = found.data;

  if (loading(found)) {
    return <CorrectionPatternSkeleton titled={titled} />;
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

  const { pattern } = detail;

  return (
    <div data-slot="correction-pattern" className="flex flex-col gap-6">
      {titled && <PageTitle>{pattern.summary}</PageTitle>}

      <PatternFacts slug={slug} teamId={teamId} pattern={pattern} />

      {decide.isError && (
        <p role="alert" className="text-destructive text-sm">
          {decide.error.message}
        </p>
      )}

      <PatternDecision
        pattern={pattern}
        blocked={filingBlockOf(detail)}
        pending={decide.isPending}
        onDecide={(decision) =>
          decide.mutate({ slug, teamId, patternId, decision })
        }
      >
        {children}
      </PatternDecision>

      <CorrectionList
        slug={slug}
        teamId={teamId}
        corrections={detail.corrections}
      />
    </div>
  );
}
