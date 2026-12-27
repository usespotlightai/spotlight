import type { ChatReaderPort } from '@work/application/ports/chat-reader.port';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';

/** The main chat that a thread continues. Null for each other chat. */
export const continuedMainChat = async (
  { teamId, scope }: Pick<Chat, 'teamId' | 'scope'>,
  mains: Pick<ChatReaderPort, 'mainOf'>,
): Promise<ChatId | null> =>
  scope.continuesMain && scope.agent ? mains.mainOf(teamId, scope.agent) : null;
