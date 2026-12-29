import type { WakeUpPlaceView } from '@agents/application/contracts/wake-up.contract';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';

// The chat itself, when its agent hears there of the tasks that came from it. Null when the main chat hears of them.
export const placeOfTasksFrom = (chat: Chat): WakeUpPlaceView | null => {
  if (!chat.scope.hearsOfItsTasks) {
    return null;
  }

  if (chat.scope.isShared) {
    return { kind: 'thread', chatId: chat.id.value };
  }

  return chat.startedBy
    ? {
        kind: 'private',
        chatId: chat.id.value,
        personId: chat.startedBy.value,
      }
    : null;
};
