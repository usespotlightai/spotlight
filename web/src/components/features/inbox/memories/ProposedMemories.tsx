import { Spool } from 'lucide-react';
import { useState } from 'react';

import { MemoryReview } from '@/components/features/inbox/memories/MemoryReview';
import { ProposedMemoriesSkeleton } from '@/components/features/inbox/memories/ProposedMemoriesSkeleton';
import { Collapsible } from '@/components/shared/Collapsible';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { DisclosureToggle } from '@/components/shared/DisclosureToggle';
import { useHarnesses } from '@/hooks/api/useHarnesses';
import { useMemoryReview } from '@/hooks/api/useMemoryReview';
import { t } from '@/lib/i18n';
import { draftFailureText, proposedSummary } from '@/lib/memory';
import { failed, loading } from '@/lib/query';

type ProposedMemoriesProps = {
  slug: string;
  teamId: string;
  taskId: string;
  runId: string;
  runTitle: string;
};

export function ProposedMemories({
  slug,
  teamId,
  taskId,
  runId,
  runTitle,
}: ProposedMemoriesProps) {
  const [open, setOpen] = useState(true);
  const review = useMemoryReview({ teamId, taskId, runId });
  const { data: harnesses } = useHarnesses();
  const memories = review.data?.memories ?? [];
  const failures = review.data?.failures ?? [];

  if (loading(review)) {
    return <ProposedMemoriesSkeleton />;
  }

  if (failed(review)) {
    return (
      <CouldNotLoad
        what={t('inbox.proposedMemories.loadErrorSubject')}
        retrying={review.isFetching}
        onRetry={() => void review.refetch()}
        className="items-start"
      />
    );
  }

  if (memories.length === 0) {
    return null;
  }

  const agent = harnesses?.find(
    (each) => each.id === memories[0]?.harness,
  )?.name;

  return (
    <div className="flex flex-col">
      <DisclosureToggle open={open} onToggle={() => setOpen((was) => !was)}>
        <Spool aria-hidden className="size-3.5" />
        {proposedSummary(memories, agent)}
      </DisclosureToggle>

      <Collapsible open={open} appear={false}>
        <div className="pt-3">
          <MemoryReview
            slug={slug}
            teamId={teamId}
            taskId={taskId}
            runId={runId}
            runTitle={runTitle}
            memories={memories}
            failures={failures}
            mayDecide={review.data?.mayDecide}
          />
          {failures.map((failure) => (
            <p
              key={failure.repository}
              data-slot="memory-draft-failure"
              className="pt-3 text-sm text-muted-foreground"
            >
              {draftFailureText(failure)}
            </p>
          ))}
        </div>
      </Collapsible>
    </div>
  );
}
