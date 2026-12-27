import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';

export const CHAT_REPLIES = Symbol('CHAT_REPLIES');

export interface ChatReply {
  readonly chatId: ChatId;
  readonly runId: RunId;
  readonly body: string;
  readonly at: Date;
}

export interface FoundWords {
  readonly at: Date;
  // The person who wrote it. Null when the agent did.
  readonly authorId: string | null;
  readonly body: string;
}

export interface ChatRepliesPort {
  // The last words of a run. The same run again replaces them.
  record(reply: ChatReply): Promise<void>;

  // What people and the agent said in these chats that holds each word. Newest first.
  search(
    chatIds: readonly ChatId[],
    words: SearchWords,
    before: Date | null,
    limit: number,
  ): Promise<readonly FoundWords[]>;
}
