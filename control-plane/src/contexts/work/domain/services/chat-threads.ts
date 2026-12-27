import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';

const answeredAt = (chat: Chat): number =>
  chat.lastWordsAt?.getTime() ?? Number.NEGATIVE_INFINITY;

/** Among the chats of one thread in another service, the one that answered last. Before any answer, the oldest. */
export const lastToAnswer = (chats: readonly Chat[]): Chat | null =>
  [...chats].sort(
    (one, other) =>
      answeredAt(other) - answeredAt(one) ||
      one.createdAt.getTime() - other.createdAt.getTime(),
  )[0] ?? null;

interface ThreadAgent {
  readonly id: AgentId;
  readonly teamId: TeamId;
}

/** The chat of an agent in a thread of another service. */
export const threadOfAgent = (
  agent: ThreadAgent,
  chats: readonly Chat[],
): Chat | null =>
  chats.find(
    (each) =>
      each.scope.isShared && (each.scope.agent?.equals(agent.id) ?? false),
  ) ?? null;

/** The chats of a thread that an agent may be told of: those that its team shares with other agents. */
export const toldTo = (
  agent: ThreadAgent,
  chats: readonly Chat[],
): readonly Chat[] =>
  chats.filter(
    (each) =>
      each.scope.isShared &&
      each.teamId.equals(agent.teamId) &&
      !(each.scope.agent?.equals(agent.id) ?? false),
  );

/** When a person last wrote in a chat, which is when its agent was last told of the rest of the thread. */
export const lastWrittenAt = (chat: Chat): Date | null =>
  [...chat.messages]
    .reverse()
    .find((each) => each.kind === 'message' && each.author !== null)?.at ??
  null;
