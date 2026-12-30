import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { AgentTurn } from '@work/domain/services/agent-turns';

/** Where a task was planned. Null for a chat that is gone. */
export type PlannedIn = 'no-chat' | Pick<Chat, 'scope'> | null;

// Nothing about such a task opens a new place that the whole team reads, whichever agent the chat was with. A chat that is
// gone can have been private. Only where the agent may do no more than answer, a thread opens with what the team reads on the
// task anyway.
const wasPrivate = (planned: PlannedIn): boolean =>
  planned !== 'no-chat' && planned?.scope.isShared !== true;

export const QuestionPlaces = {
  /**
   * Whether a question gets a thread for itself. One that the agent would answer in its main chat does, so that it waits
   * behind nothing else there. One that the agent took over still waits behind the run that did so: beside it, two runs would
   * work on the same question. Where the agent may only answer the task, only a thread of its own keeps it to that, so there
   * each question gets one.
   */
  getsThread: ({
    task,
    turn,
    planned,
    inMain,
  }: {
    readonly task: Pick<Task, 'followerOnlyAnswers'>;
    readonly turn: Pick<AgentTurn, 'isTakenOver'>;
    readonly planned: PlannedIn;
    // Whether the agent would answer in its main chat otherwise.
    readonly inMain: boolean;
  }): boolean =>
    task.followerOnlyAnswers ||
    (inMain && !turn.isTakenOver && !wasPrivate(planned)),
};
