import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { holdsEachWord } from '@platform/persistence/drizzle/word-search';
import type { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import type {
  ChatRepliesPort,
  ChatReply,
  FoundWords,
  SaidWords,
  SearchedChat,
} from '@work/application/ports/chat-replies.port';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import {
  chatMessage,
  chatReply,
} from '@work/infrastructure/persistence/drizzle/schemas/chat.schema';
import { and, desc, eq, gt, inArray, isNotNull, lt, or } from 'drizzle-orm';

type Said = Pick<typeof chatMessage | typeof chatReply, 'chatId' | 'at'>;

@Injectable()
export class DrizzleChatReplies implements ChatRepliesPort {
  constructor(private readonly context: DrizzleContext) {}

  async record(reply: ChatReply): Promise<void> {
    await this.context.db
      .insert(chatReply)
      .values({
        chatId: reply.chatId.value,
        runId: reply.runId.value,
        body: reply.body,
        at: reply.at,
      })
      .onConflictDoUpdate({
        target: chatReply.runId,
        set: { body: reply.body, at: reply.at },
      });
  }

  async search(
    chats: readonly SearchedChat[],
    words: SearchWords,
    before: Date | null,
    limit: number,
  ): Promise<readonly FoundWords[]> {
    if (chats.length === 0) {
      return [];
    }

    // One condition for each time, as an agent can have thousands of threads.
    const timeOf = ({ until }: SearchedChat) => until?.getTime() ?? null;
    const within = ({ chatId, at }: Said) =>
      or(
        ...[...new Set(chats.map(timeOf))].map((time) =>
          and(
            inArray(
              chatId,
              chats
                .filter((each) => timeOf(each) === time)
                .map(({ id }) => id.value),
            ),
            time === null ? undefined : lt(at, new Date(time)),
          ),
        ),
      );
    const written = await this.context.db
      .select({
        at: chatMessage.at,
        authorId: chatMessage.authorId,
        body: chatMessage.body,
      })
      .from(chatMessage)
      .where(
        and(
          within(chatMessage),
          eq(chatMessage.kind, 'message'),
          before ? lt(chatMessage.at, before) : undefined,
          holdsEachWord(words, [chatMessage.body]),
        ),
      )
      .orderBy(desc(chatMessage.at))
      .limit(limit);
    const replied = await this.context.db
      .select({ at: chatReply.at, body: chatReply.body })
      .from(chatReply)
      .where(
        and(
          within(chatReply),
          before ? lt(chatReply.at, before) : undefined,
          holdsEachWord(words, [chatReply.body]),
        ),
      )
      .orderBy(desc(chatReply.at))
      .limit(limit);

    return [...written, ...replied.map((each) => ({ ...each, authorId: null }))]
      .sort((one, other) => other.at.getTime() - one.at.getTime())
      .slice(0, limit);
  }

  async latest(
    chatIds: readonly ChatId[],
    after: Date | null,
    limit: number,
  ): Promise<readonly SaidWords[]> {
    const chats = chatIds.map((each) => each.value);
    const written = await this.context.db
      .select({
        chatId: chatMessage.chatId,
        at: chatMessage.at,
        authorId: chatMessage.authorId,
        body: chatMessage.body,
      })
      .from(chatMessage)
      .where(
        and(
          inArray(chatMessage.chatId, chats),
          eq(chatMessage.kind, 'message'),
          isNotNull(chatMessage.authorId),
          after ? gt(chatMessage.at, after) : undefined,
        ),
      )
      .orderBy(desc(chatMessage.at))
      .limit(limit);
    const replied = await this.context.db
      .select({
        chatId: chatReply.chatId,
        at: chatReply.at,
        body: chatReply.body,
      })
      .from(chatReply)
      .where(
        and(
          inArray(chatReply.chatId, chats),
          after ? gt(chatReply.at, after) : undefined,
        ),
      )
      .orderBy(desc(chatReply.at))
      .limit(limit);

    return [...written, ...replied.map((each) => ({ ...each, authorId: null }))]
      .sort((one, other) => other.at.getTime() - one.at.getTime())
      .slice(0, limit);
  }
}
