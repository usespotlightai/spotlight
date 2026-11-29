import { ListPlus } from 'lucide-react';
import { type RefObject, use, useRef, useState } from 'react';

import { TaskRunProposal } from '@/components/features/agent/TaskRunProposal';
import { RunProposedTasksSkeleton } from '@/components/features/inbox/proposals/RunProposedTasksSkeleton';
import { Collapsible } from '@/components/shared/Collapsible';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { Dockable } from '@/components/shared/decision-tray/Dockable';
import { DisclosureToggle } from '@/components/shared/DisclosureToggle';
import { useTaskProposals } from '@/hooks/api/useTaskProposals';
import { DecisionTrayContext, dockedRuns } from '@/lib/decision-tray';
import { failed, loading } from '@/lib/query';
import {
  ofRun,
  proposedTasksSummary,
  taskProposalDecisionId,
  waitedForIn,
} from '@/lib/task-proposal';

type RunProposedTasksProps = {
  slug: string;
  teamId: string;
  taskId: string;
  runId: string;
  awaiting?: RefObject<Set<number>>;
};

export function RunProposedTasks({
  slug,
  teamId,
  taskId,
  runId,
  awaiting,
}: RunProposedTasksProps) {
  const [open, setOpen] = useState(true);
  const own = useRef(new Set<number>());
  const query = useTaskProposals(teamId, taskId);
  const all = query.data ?? [];
  const proposals = ofRun(all, runId);
  const runs = dockedRuns(
    use(DecisionTrayContext),
    proposals.map(taskProposalDecisionId),
  );

  if (loading(query)) {
    return <RunProposedTasksSkeleton />;
  }

  if (failed(query)) {
    return (
      <CouldNotLoad
        what="The tasks this run proposed"
        retrying={query.isFetching}
        onRetry={() => void query.refetch()}
        className="items-start"
      />
    );
  }

  if (proposals.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col">
      <DisclosureToggle open={open} onToggle={() => setOpen((was) => !was)}>
        <ListPlus aria-hidden className="size-3.5" />
        {proposedTasksSummary(proposals)}
      </DisclosureToggle>

      <Collapsible open={open} appear={false}>
        <ul className="flex flex-col gap-3 pt-3">
          {proposals.map((entry) => {
            const id = taskProposalDecisionId(entry);
            const run = runs.get(id);

            return (
              run !== 0 && (
                <li key={entry.number}>
                  <Dockable id={id} run={run}>
                    <TaskRunProposal
                      slug={slug}
                      teamId={teamId}
                      taskId={taskId}
                      entry={entry}
                      blockerTitles={waitedForIn(all, entry)}
                      awaiting={awaiting ?? own}
                    />
                  </Dockable>
                </li>
              )
            );
          })}
        </ul>
      </Collapsible>
    </div>
  );
}
