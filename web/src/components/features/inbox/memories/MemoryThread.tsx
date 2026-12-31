import { InboxDetailLayout } from '@/components/features/inbox/InboxDetailLayout';
import { ProposedMemories } from '@/components/features/inbox/memories/ProposedMemories';
import { useDockedMemories } from '@/components/features/inbox/memories/useDockedMemories';
import { RunThread } from '@/components/features/inbox/RunThread';
import type { BreadcrumbSegment } from '@/components/shell/layout/Breadcrumbs';
import { useMemoryReview } from '@/hooks/api/useMemoryReview';
import { fromAnAnswer } from '@/lib/memory';
import { loading } from '@/lib/query';

type MemoryThreadProps = {
  slug: string;
  teamId: string;
  taskId: string;
  runId: string;
  runTitle: string;
  trail: readonly BreadcrumbSegment[];
};

export function MemoryThread({
  slug,
  teamId,
  taskId,
  runId,
  runTitle,
  trail,
}: MemoryThreadProps) {
  const about = { slug, teamId, taskId, runId };
  const docked = useDockedMemories({
    slug,
    teamId,
    taskId,
    runIds: [runId],
    runTitle,
  });

  const review = useMemoryReview({ teamId, taskId, runId });
  const memories = review.data?.memories ?? [];

  // What an agent learned from an answer has no run on the task to show.
  if (memories.length > 0 && memories.every(fromAnAnswer)) {
    return (
      <InboxDetailLayout trail={trail}>
        <ProposedMemories {...about} runTitle={runTitle} />
      </InboxDetailLayout>
    );
  }

  return (
    <RunThread
      key={about.runId}
      {...about}
      trail={trail}
      docked={docked}
      pending={loading(review)}
      after={<ProposedMemories {...about} runTitle={runTitle} />}
    />
  );
}
