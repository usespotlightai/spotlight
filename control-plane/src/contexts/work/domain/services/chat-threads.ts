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
