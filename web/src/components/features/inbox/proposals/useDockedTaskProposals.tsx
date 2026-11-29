import { type RefObject, useRef } from 'react';

import { TaskRunProposal } from '@/components/features/agent/TaskRunProposal';
import { useTaskProposals } from '@/hooks/api/useTaskProposals';
import { stillOpen } from '@/lib/chat';
import type { DockedDecision } from '@/lib/decision-tray';
import { taskProposalDecisionId, waitedForIn } from '@/lib/task-proposal';

type DockedTaskProposalsOf = {
  slug: string;
  teamId: string;
  taskId: string;
  runIds: readonly string[];
};

type DockedTaskProposals = {
  docked: DockedDecision[];
  awaiting: RefObject<Set<number>>;
};

export function useDockedTaskProposals({
  slug,
  teamId,
  taskId,
  runIds,
}: DockedTaskProposalsOf): DockedTaskProposals {
  const awaiting = useRef(new Set<number>());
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
            kind: 'Task proposal',
            label: entry.proposal.title,
            group: 'Tasks proposed',
            content: (
              <TaskRunProposal
                slug={slug}
                teamId={teamId}
                taskId={taskId}
                entry={entry}
                blockerTitles={waitedForIn(all, entry)}
                awaiting={awaiting}
              />
            ),
          },
        ]
      : [],
  );

  return { docked, awaiting };
}
