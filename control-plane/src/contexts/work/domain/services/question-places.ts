import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { AgentTurn } from '@work/domain/services/agent-turns';

/** Where a task was planned. Null for a chat that is gone. */
export type PlannedIn = 'no-chat' | Pick<Chat, 'scope'> | null;

// Nothing about such a task opens a new place that the whole team reads, whichever agent the chat was with. A chat that is
// gone can have been private.
const wasPrivate = (planned: PlannedIn): boolean =>
  planned !== 'no-chat' && planned?.scope.isShared !== true;

export const QuestionPlaces = {
  /**
   * Whether a question that the agent would answer in its main chat gets a thread for itself, so that it waits behind nothing
   * else there. One that the agent took over still waits behind the run that did so: beside it, two runs would work on the
   * same question.
   */
  getsThread: (
    turn: Pick<AgentTurn, 'isTakenOver'>,
    planned: PlannedIn,
  ): boolean => !turn.isTakenOver && !wasPrivate(planned),
};
