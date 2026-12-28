import { SearchX } from 'lucide-react';
import type { ReactNode } from 'react';

import { AddressedWarning } from '@/components/features/maintenance/AddressedWarning';
import { CorrectionList } from '@/components/features/maintenance/CorrectionList';
import { FixLandedAgainNote } from '@/components/features/maintenance/FixLandedAgainNote';
import { PatternDecision } from '@/components/features/maintenance/PatternDecision';
import { PatternFacts } from '@/components/features/maintenance/PatternFacts';
import { PatternLinks } from '@/components/features/maintenance/PatternLinks';
import { PatternSkeleton } from '@/components/features/maintenance/PatternSkeleton';
import { UsageFindingDetails } from '@/components/features/maintenance/UsageFindingDetails';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { EmptyState } from '@/components/shared/EmptyState';
import { usePattern, useDecidePattern } from '@/hooks/api/useMaintenance';
import { notFound } from '@/lib/error';
import { t } from '@/lib/i18n';
import {
  addressedOf,
  changeBlockOf,
  filingBlockOf,
  filingOffered,
  refusalOf,
} from '@/lib/maintenance';
import { failed, loading } from '@/lib/query';

type PatternReviewProps = {
  slug: string;
  teamId: string;
  patternId: string;
  titled?: boolean;
  fallback?: ReactNode;
};

export function PatternReview({
  slug,
  teamId,
  patternId,
  titled = false,
  fallback,
}: PatternReviewProps) {
  const found = usePattern(teamId, patternId);
  const decide = useDecidePattern();
  const detail = found.data;

  if (loading(found)) {
    return <PatternSkeleton titled={titled} />;
  }

  if (failed(found) && !notFound(found.error)) {
    return (
      <>
        <CouldNotLoad
          what={t('maintenance.patternReview.loadErrorSubject')}
          retrying={found.isFetching}
          onRetry={() => void found.refetch()}
        />
        {fallback}
      </>
    );
  }

  if (!detail) {
    return (
      fallback ?? (
        <EmptyState
          icon={SearchX}
          title={t('maintenance.patternReview.goneTitle')}
          className="mx-auto mt-16"
        >
          {t('maintenance.patternReview.goneDescription')}
        </EmptyState>
      )
    );
  }

  const { pattern } = detail;
  const addressed = addressedOf(pattern);

  return (
    <div data-slot="pattern" className="flex flex-col gap-6">
      {titled && (
        <h3 className="font-medium text-base text-foreground">
          {detail.source === 'usage'
            ? (detail.pattern.finding.prose?.headline ?? pattern.summary)
            : pattern.summary}
        </h3>
      )}

      <PatternFacts slug={slug} teamId={teamId} pattern={pattern} />

      {/* A server from before this sends no such field. */}
      {detail.fixLandedAgain && (
        <FixLandedAgainNote landed={detail.fixLandedAgain} />
      )}

      <PatternLinks
        slug={slug}
        teamId={teamId}
        pattern={pattern}
        blocked={changeBlockOf(detail, 'unlink')}
      />

      {detail.source === 'usage' ? (
        <UsageFindingDetails
          slug={slug}
          teamId={teamId}
          finding={detail.pattern.finding}
        />
      ) : (
        <CorrectionList
          slug={slug}
          teamId={teamId}
          corrections={detail.corrections}
        />
      )}

      {addressed !== null && <AddressedWarning addressed={addressed} />}

      {decide.isError && (
        <p role="alert" className="text-destructive text-sm">
          {refusalOf(decide.error.message)}
        </p>
      )}

      <PatternDecision
        teamId={teamId}
        pattern={pattern}
        blocked={filingBlockOf(detail)}
        dismissBlocked={changeBlockOf(detail, 'dismiss')}
        offered={filingOffered(detail)}
        pending={decide.isPending}
        onDecide={(decision) =>
          decide.mutate({ slug, teamId, patternId, decision })
        }
        onFileTask={(task) =>
          decide.mutateAsync({
            slug,
            teamId,
            patternId,
            decision: 'file',
            task,
          })
        }
      />
    </div>
  );
}
