import { itemAt } from '@shared-kernel/domain/item-at';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { MessagePosition } from '@work/domain/value-objects/message-position.vo';

const ASKS = 'agent-asks';
const PROPOSES = 'agent-proposes';

// What a notice of an agent is about: a question in a chat, or one thing there that somebody decides.
export const AgentQuestion = {
  in: (chatId: ChatId): string => `${ASKS}:${chatId.value}`,

  toDecide: (chatId: ChatId, position: MessagePosition): string =>
    `${PROPOSES}:${chatId.value}:${position.value}`,

  chatOf(subject: string): string | null {
    const parts = subject.split(':');
    const kind = itemAt(parts, 0);

    return kind === ASKS || kind === PROPOSES
      ? (itemAt(parts, 1) ?? null)
      : null;
  },
};
