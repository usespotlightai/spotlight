import type { ReactNode } from 'react';

import { TaskRunProposal } from '@/components/features/agent/TaskRunProposal';
import { MoveMarker } from '@/components/features/runs/MoveMarker';
import { ReviewMarker } from '@/components/features/runs/ReviewMarker';
import { ReviewNote } from '@/components/features/runs/ReviewNote';
import { RunRow } from '@/components/features/runs/RunRow';
import { useTaskMoves } from '@/hooks/api/useTaskMoves';
import { useTaskProposals } from '@/hooks/api/useTaskProposals';
import { useTaskRuns } from '@/hooks/api/useTaskRuns';
import { useProposalWaits } from '@/hooks/useProposalWaits';
import type { TaskHoldResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { runPath } from '@/lib/run';
import {
  replacementIn,
  type TaskProposal,
  waitedForIn,
} from '@/lib/task-proposal';

type TaskActivityProps = {
  slug: string | undefined;
  teamId: string | undefined;
  taskId: string;
  hold: TaskHoldResponseDto | null;
};

type Entry = { readonly at: string; readonly rows: ReactNode[] };

const newestFirst = (runsNewestFirst: Entry[], others: Entry[]): Entry[] => {
  const left = others.toSorted(
    (one, other) => Date.parse(other.at) - Date.parse(one.at),
  );
  const merged: Entry[] = [];

  for (const run of runsNewestFirst) {
    const firstAtOrBefore = left.findIndex(
      (other) => Date.parse(other.at) <= Date.parse(run.at),
    );

    merged.push(
      ...left.splice(0, firstAtOrBefore === -1 ? left.length : firstAtOrBefore),
      run,
    );
  }

  return [...merged, ...left];
};

export function TaskActivity({
  slug,
  teamId,
  taskId,
  hold,
}: TaskActivityProps) {
  const { data: runs } = useTaskRuns(teamId, taskId);
  const { data: moves } = useTaskMoves(teamId, taskId);
  const { data: proposals = [] } = useTaskProposals(teamId, taskId);
  const waits = useProposalWaits();
  const proposalOf = (entry: TaskProposal) =>
    nonEmpty(slug) && nonEmpty(teamId) ? (
      <li key={`proposal-${entry.number}`} className="py-1.5">
        <TaskRunProposal
          slug={slug}
          teamId={teamId}
          taskId={taskId}
          entry={entry}
          blockerTitles={waitedForIn(proposals, entry)}
          replacement={replacementIn(proposals, entry)}
          waits={waits}
        />
      </li>
    ) : null;

  const entries = newestFirst(
    (runs ?? []).map((run) => ({
      at: run.startedAt,
      rows: [
        run.review && (run.waitingForYou || run.review.state !== 'pending') && (
          <ReviewMarker
            key={`${run.id}-review`}
            slug={slug}
            review={run.review}
            runId={run.id}
            at={run.updatedAt}
          />
        ),
        run.review?.state === 'pending' &&
          run.waitingForYou &&
          nonEmpty(slug) &&
          nonEmpty(teamId) && (
            <ReviewNote
              key={`${run.id}-note`}
              slug={slug}
              teamId={teamId}
              taskId={taskId}
              runId={run.id}
              conversationId={run.review.conversationId}
            />
          ),
        <RunRow
          key={run.id}
          run={run}
          teamId={teamId}
          to={
            nonEmpty(slug) && nonEmpty(teamId)
              ? runPath(slug, teamId, run.id)
              : ''
          }
          inTrail
          onHold={hold?.runId === run.id ? hold : null}
        />,
      ],
    })),
    [
      ...(moves ?? []).map((move) => ({
        at: move.at,
        rows: [<MoveMarker key={`move-${move.position}`} move={move} />],
      })),
      ...proposals.map((entry) => ({
        at: entry.proposedAt,
        rows: [proposalOf(entry)],
      })),
    ],
  );

  if (entries.length === 0) {
    return null;
  }

  return (
    <section className="flex flex-col gap-3 border-border border-t pt-6">
      <h2 className="font-semibold text-foreground text-sm">
        {t('runs.taskActivity.activity')}
      </h2>

      <ul className="flex flex-col gap-0.5">
        {entries.flatMap((entry) => entry.rows)}
      </ul>
    </section>
  );
}
