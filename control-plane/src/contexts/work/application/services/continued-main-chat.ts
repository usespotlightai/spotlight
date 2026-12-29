import type { MainChatsPort } from '@work/application/ports/main-chats.port';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';

/** The main chat that a thread shares words and artifacts with. Null for each other chat. */
export const continuedMainChat = async (
  { teamId, scope }: Pick<Chat, 'teamId' | 'scope'>,
  mains: Pick<MainChatsPort, 'mainOf'>,
): Promise<ChatId | null> =>
  scope.sharesWithMain && scope.agent
    ? mains.mainOf(teamId, scope.agent)
    : null;

/** The chat that keeps the artifacts of a chat. A thread of the team shares those of the main chat, so both add versions to the same ones. */
export const artifactHomeOf = async (
  chat: Pick<Chat, 'id' | 'teamId' | 'scope'>,
  mains: Pick<MainChatsPort, 'mainOf'>,
): Promise<ChatId> => (await continuedMainChat(chat, mains)) ?? chat.id;
