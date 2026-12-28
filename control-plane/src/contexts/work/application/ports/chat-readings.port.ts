import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';

export const CHAT_READINGS = Symbol('CHAT_READINGS');

// When each person last read a chat that a team shares.
export interface ChatReadingsPort {
  record(chatId: ChatId, person: UserId, at: Date): Promise<void>;
}
