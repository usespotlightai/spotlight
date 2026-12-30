import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';

// A private chat as it was stored before every chat had an agent.
export const withoutAgent = (chat: Chat): Chat =>
  Chat.rehydrate({ ...chat, scope: ChatScope.rehydrate('private', null) });
