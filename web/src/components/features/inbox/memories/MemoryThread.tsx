import { ProposedMemories } from '@/components/features/inbox/memories/ProposedMemories';
import { useDockedMemories } from '@/components/features/inbox/memories/useDockedMemories';
import { RunThread } from '@/components/features/inbox/RunThread';
import type { BreadcrumbSegment } from '@/components/shell/layout/Breadcrumbs';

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

  return (
    <RunThread
      key={about.runId}
      {...about}
      trail={trail}
      docked={docked}
      after={<ProposedMemories {...about} runTitle={runTitle} />}
    />
  );
}
