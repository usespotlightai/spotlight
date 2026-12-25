import { ListPlus } from 'lucide-react';
import { useState } from 'react';

import { TaskRunProposal } from '@/components/features/agent/TaskRunProposal';
import { RunProposedTasksSkeleton } from '@/components/features/inbox/proposals/RunProposedTasksSkeleton';
import { Collapsible } from '@/components/shared/Collapsible';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { Dockable } from '@/components/shared/decision-tray/Dockable';
import { DisclosureToggle } from '@/components/shared/DisclosureToggle';
import { useTaskProposals } from '@/hooks/api/useTaskProposals';
import { type ProposalWaits, useProposalWaits } from '@/hooks/useProposalWaits';
import { t } from '@/lib/i18n';
import { failed, loading } from '@/lib/query';
import {
  ofRun,
  proposedTasksSummary,
  taskProposalDecisionId,
  replacementIn,
  waitedForIn,
} from '@/lib/task-proposal';

type RunProposedTasksProps = {
  slug: string;
  teamId: string;
  taskId: string;
  runId: string;
  waits?: ProposalWaits;
};

export function RunProposedTasks({
  slug,
  teamId,
  taskId,
  runId,
  waits,
}: RunProposedTasksProps) {
  const [open, setOpen] = useState(true);
  const own = useProposalWaits();
  const query = useTaskProposals(teamId, taskId);
  const all = query.data ?? [];
  const proposals = ofRun(all, runId);

  if (loading(query)) {
    return <RunProposedTasksSkeleton />;
  }

  if (failed(query)) {
    return (
      <CouldNotLoad
        what={t('inbox.runProposedTasks.theTasksThisRunProposed')}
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
          {proposals.map((entry) => (
            <li key={entry.number}>
              <Dockable id={taskProposalDecisionId(entry)}>
                <TaskRunProposal
                  slug={slug}
                  teamId={teamId}
                  taskId={taskId}
                  entry={entry}
                  blockerTitles={waitedForIn(all, entry)}
                  replacement={replacementIn(all, entry)}
                  waits={waits ?? own}
                />
              </Dockable>
            </li>
          ))}
        </ul>
      </Collapsible>
    </div>
  );
}
