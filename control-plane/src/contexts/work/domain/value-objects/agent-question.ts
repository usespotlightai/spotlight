import { itemAt } from '@shared-kernel/domain/item-at';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { GoalId } from '@work/domain/value-objects/goal-id.vo';
import type { MessagePosition } from '@work/domain/value-objects/message-position.vo';

const ASKS = 'agent-asks';
const PROPOSES = 'agent-proposes';
const GOAL = 'agent-goal';

// What a notice of an agent is about: a question in a chat, or one thing there that somebody decides.
export const AgentQuestion = {
  in: (chatId: ChatId): string => `${ASKS}:${chatId.value}`,

  toDecide: (chatId: ChatId, position: MessagePosition): string =>
    `${PROPOSES}:${chatId.value}:${position.value}`,

  onGoal: (chatId: ChatId, goalId: GoalId): string =>
    `${GOAL}:${chatId.value}:${goalId.value}`,

  chatOf(subject: string): string | null {
    const parts = subject.split(':');
    const kind = itemAt(parts, 0);

    return kind === ASKS || kind === PROPOSES || kind === GOAL
      ? (itemAt(parts, 1) ?? null)
      : null;
  },
};
