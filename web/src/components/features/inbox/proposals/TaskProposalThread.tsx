import { useRef } from 'react';

import { TaskRunProposal } from '@/components/features/agent/TaskRunProposal';
import { RunProposedTasks } from '@/components/features/inbox/proposals/RunProposedTasks';
import { RunThread } from '@/components/features/inbox/RunThread';
import type { BreadcrumbSegment } from '@/components/shell/layout/Breadcrumbs';
import { useTaskProposals } from '@/hooks/api/useTaskProposals';
import { stillOpen } from '@/lib/chat';
import type { DockedDecision } from '@/lib/decision-tray';
import {
  ofRun,
  taskProposalDecisionId,
  waitedForIn,
} from '@/lib/task-proposal';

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
  const { data: all = [] } = useTaskProposals(teamId, taskId);
  const awaiting = useRef(new Set<number>());
  const about = { slug, teamId, taskId, runId };
  const docked = ofRun(all, runId).flatMap((entry): DockedDecision[] =>
    stillOpen(entry.proposal)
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

  return (
    <RunThread
      {...about}
      trail={trail}
      docked={docked}
      after={<RunProposedTasks {...about} awaiting={awaiting} />}
    />
  );
}
