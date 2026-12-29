import type { ReactNode } from 'react';

import { TaskRunProposal } from '@/components/features/agent/TaskRunProposal';
import { AgentNote } from '@/components/features/inbox/conversation/AgentNote';
import { AgentNoteTag } from '@/components/features/inbox/conversation/AgentNoteTag';
import { WordsToAgent } from '@/components/features/inbox/conversation/WordsToAgent';
import { MoveMarker } from '@/components/features/runs/MoveMarker';
import { ReviewMarker } from '@/components/features/runs/ReviewMarker';
import { ReviewNote } from '@/components/features/runs/ReviewNote';
import { RunComposer } from '@/components/features/runs/RunComposer';
import { RunRow } from '@/components/features/runs/RunRow';
import { useAgentNotes } from '@/hooks/api/useAgentNotes';
import { useMessagesInFlight } from '@/hooks/api/useSendMessage';
import { useTaskMoves } from '@/hooks/api/useTaskMoves';
import { useTaskProposals } from '@/hooks/api/useTaskProposals';
import { useTaskRuns } from '@/hooks/api/useTaskRuns';
import { useProposalWaits } from '@/hooks/useProposalWaits';
import {
  byAgent,
  lastAgentAnswer,
  taggedAtWork,
  toAgent,
} from '@/lib/agent-note';
import type { TaskHoldResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import {
  type Run,
  runPath,
  waitingForReply,
  type YourMessage,
} from '@/lib/run';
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
  yourMessage?: YourMessage;
  assignee?: string;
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
  yourMessage,
  assignee,
}: TaskActivityProps) {
  const { data: runs } = useTaskRuns(teamId, taskId);
  const { data: moves } = useTaskMoves(teamId, taskId);
  const { data: proposals = [] } = useTaskProposals(teamId, taskId);
  const { data: agentNotes = [] } = useAgentNotes(teamId, taskId);
  const inFlight = useMessagesInFlight((runs ?? []).map((run) => run.id));
  // An earlier reply does not count once the run asked again.
  const isSending = (run: Run) =>
    inFlight.some(
      (each) =>
        each.runId === run.id && each.sentAt >= Date.parse(run.updatedAt),
    );
  const agentAnswer = lastAgentAnswer(agentNotes);
  const waits = useProposalWaits(taskId);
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
        run.review?.state === 'pending' &&
          run.yourMessage === 'answer' &&
          nonEmpty(slug) &&
          nonEmpty(teamId) && (
            <li key={`${run.id}-reply`} className="pt-1 pb-3">
              {isSending(run) ? (
                <p role="status" className="px-2 text-muted-foreground text-sm">
                  {t('runs.taskReply.sending')}
                </p>
              ) : (
                <RunComposer
                  slug={slug}
                  teamId={teamId}
                  runId={run.id}
                  taskId={taskId}
                  station={
                    run.station?.name ?? t('runs.runFooter.unnamedStation')
                  }
                  stoppable={false}
                  yourMessage="answer"
                />
              )}
            </li>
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
      ...agentNotes.filter(byAgent).map((note) => ({
        at: note.at,
        rows: [
          <AgentNote
            key={`agent-note-${note.position}`}
            note={note}
            teamId={teamId}
            correctableOn={note.position === agentAnswer ? taskId : undefined}
            className="px-2 pt-1 pb-3"
          />,
        ],
      })),
      ...agentNotes.filter(toAgent).map((note) => ({
        at: note.at,
        rows: [<WordsToAgent key={`words-${note.position}`} note={note} />],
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
        {t('runs.taskActivity.title')}
      </h2>

      {yourMessage === 'awaits-another' && (
        <p className="text-muted-foreground text-sm">
          {waitingForReply(assignee)}
        </p>
      )}

      <ul className="flex flex-col gap-0.5">
        {taggedAtWork(agentNotes).map((agent) => (
          <li key={agent.id} role="status" className="px-2 pt-1 pb-3">
            <AgentNoteTag agent={agent} working teamId={teamId} />
          </li>
        ))}

        {entries.flatMap((entry) => entry.rows)}
      </ul>
    </section>
  );
}
