import { Repeat } from 'lucide-react';

import { OVERVIEW_LAYOUT } from '@/components/features/insights/overview-layout';
import { GroupingSpendTiles } from '@/components/features/maintenance/GroupingSpendTiles';
import { LinePatterns } from '@/components/features/maintenance/LinePatterns';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { EmptyState } from '@/components/shared/EmptyState';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { useLines } from '@/hooks/api/useLines';
import { failed, loading } from '@/lib/query';

type PatternsTabProps = {
  slug: string;
  teamId: string;
};

export function PatternsTab({ slug, teamId }: PatternsTabProps) {
  const lines = useLines(teamId);

  if (loading(lines)) {
    return (
      <LoadingStatus label="Loading the lines">
        <SkeletonLine className="w-32 text-base leading-7" />
      </LoadingStatus>
    );
  }

  if (failed(lines) || !lines.data) {
    return (
      <CouldNotLoad
        what="The team's lines"
        retrying={lines.isFetching}
        onRetry={() => void lines.refetch()}
      />
    );
  }

  if (lines.data.length === 0) {
    return (
      <EmptyState icon={Repeat} title="No lines yet" className="mx-auto mt-16">
        Patterns show here when people correct agents on a line.
      </EmptyState>
    );
  }

  return (
    <div className={OVERVIEW_LAYOUT}>
      <GroupingSpendTiles teamId={teamId} />
      {lines.data.map((line) => (
        <LinePatterns
          key={line.id}
          slug={slug}
          teamId={teamId}
          lineId={line.id}
          name={line.name}
        />
      ))}
    </div>
  );
}
