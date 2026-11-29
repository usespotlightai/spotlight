import { RunProposedTasks } from '@/components/features/inbox/proposals/RunProposedTasks';
import { useDockedTaskProposals } from '@/components/features/inbox/proposals/useDockedTaskProposals';
import { RunThread } from '@/components/features/inbox/RunThread';
import type { BreadcrumbSegment } from '@/components/shell/layout/Breadcrumbs';

type TaskProposalThreadProps = {
  slug: string;
  teamId: string;
  taskId: string;
  runId: string;
  trail: readonly BreadcrumbSegment[];
};

export function TaskProposalThread({
  slug,
  teamId,
  taskId,
  runId,
  trail,
}: TaskProposalThreadProps) {
  const about = { slug, teamId, taskId, runId };
  const { docked, awaiting } = useDockedTaskProposals({
    slug,
    teamId,
    taskId,
    runIds: [runId],
  });

  return (
    <RunThread
      {...about}
      trail={trail}
      docked={docked}
      after={<RunProposedTasks {...about} awaiting={awaiting} />}
    />
  );
}
