import { TaskRunProposal } from '@/components/features/agent/TaskRunProposal';
import { useTaskProposals } from '@/hooks/api/useTaskProposals';
import { type ProposalWaits, useProposalWaits } from '@/hooks/useProposalWaits';
import { stillOpen } from '@/lib/chat';
import type { DockedDecision } from '@/lib/decision-tray';
import { t } from '@/lib/i18n';
import { taskProposalDecisionId, waitedForIn } from '@/lib/task-proposal';

type DockedTaskProposalsOf = {
  slug: string;
  teamId: string;
  taskId: string;
  runIds: readonly string[];
};

type DockedTaskProposals = {
  docked: DockedDecision[];
  waits: ProposalWaits;
};

export function useDockedTaskProposals({
  slug,
  teamId,
  taskId,
  runIds,
}: DockedTaskProposalsOf): DockedTaskProposals {
  const waits = useProposalWaits();
  const { data: all = [] } = useTaskProposals(
    runIds.length > 0 ? teamId : undefined,
    taskId,
  );
  const asking = new Set(runIds);
  const docked = all.flatMap((entry): DockedDecision[] =>
    asking.has(entry.runId) && stillOpen(entry.proposal)
      ? [
          {
            id: taskProposalDecisionId(entry),
            kind: t('inbox.useDockedTaskProposals.taskProposal'),
            label: entry.proposal.title,
            groupId: 'tasks',
            group: t('inbox.useDockedTaskProposals.tasksProposed'),
            content: (
              <TaskRunProposal
                slug={slug}
                teamId={teamId}
                taskId={taskId}
                entry={entry}
                blockerTitles={waitedForIn(all, entry)}
                waits={waits}
              />
            ),
          },
        ]
      : [],
  );

  return { docked, waits };
}
