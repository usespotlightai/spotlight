import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { distinct } from '@shared-kernel/domain/distinct';
import type { JsonValue } from '@shared-kernel/domain/json-value';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ChatReaderPort } from '@work/application/ports/chat-reader.port';
import type {
  ChatRepliesPort,
  SearchedChat,
} from '@work/application/ports/chat-replies.port';
import type { ChatToolDeclaration } from '@work/application/ports/chat-tool-extensions.port';
import { excerptOf } from '@work/application/rendering/excerpt';
import {
  AgentTool,
  type AgentToolContext,
  type AgentToolInputs,
  textIn,
  textInput,
} from '@work/application/services/agent-tools/agent-tool';
import { sharedMainChat } from '@work/application/services/shared-main-chat';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';

const AT_ONCE = 20;

const MAX_LENGTH = 2_000;

export class SearchConversationTool extends AgentTool {
  readonly declaration: ChatToolDeclaration = {
    tool: 'search-conversation',
    description:
      'Find older messages of this conversation, from people and from you. In a thread of your team, also those of your main conversation. There, and in a thread for a question of a task, also those of all such threads. Newest first.',
    readOnly: true,
    inputs: [
      textInput('words', 'Each message found has all of these words', {
        required: true,
      }),
      textInput(
        'before',
        'Only messages older than this time, as in 2026-12-27T09:00:00Z, to read on',
      ),
    ],
  };

  constructor(
    private readonly chats: Pick<ChatRepository, 'find'>,
    private readonly mains: Pick<
      ChatReaderPort,
      'mainOf' | 'questionThreadsOf'
    >,
    private readonly replies: ChatRepliesPort,
    private readonly people: PersonReaderPort,
  ) {
    super();
  }

  protected override briefed(): Promise<string> {
    return Promise.resolve(
      '## Older messages\n\nThis conversation can be longer than what you see, and a thread shows nothing of your main conversation but the message it started from, if any. Before you say that you do not know something, or ask a person again, look for it with `spotlight tools call search-conversation --words "…"`. Try other words when you find nothing.',
    );
  }

  protected async use(
    context: AgentToolContext,
    inputs: AgentToolInputs,
  ): Promise<JsonValue> {
    const before = textIn(inputs, 'before');
    const until = before === null ? null : new Date(before);

    if (until && Number.isNaN(until.getTime())) {
      throw this.refused(
        'needs a time as --before, as in 2026-12-27T09:00:00Z',
      );
    }

    const found = await this.replies.search(
      await this.readFrom(ChatId.of(context.chatId)),
      SearchWords.of(this.required(inputs, 'words')),
      until,
      AT_ONCE,
    );
    const people = await this.people.findMany(
      distinct(
        found.flatMap((each) =>
          nonEmpty(each.authorId) ? [UserId.of(each.authorId)] : [],
        ),
      ),
    );

    return {
      messages: found.map((each) => ({
        at: each.at.toISOString(),
        from: nonEmpty(each.authorId)
          ? (people.get(each.authorId)?.name ?? 'somebody who left')
          : 'you',
        text: excerptOf(each.body, MAX_LENGTH) ?? '',
      })),
      more: found.length === AT_ONCE,
    };
  }

  private async readFrom(id: ChatId): Promise<readonly SearchedChat[]> {
    const chat = await this.chats.find(id);

    if (!chat) {
      return [{ id, until: null }];
    }

    const { teamId, scope } = chat;
    const main = await sharedMainChat(chat, this.mains);
    const questions =
      scope.agent && scope.actsAsMain
        ? await this.mains.questionThreadsOf(teamId, scope.agent)
        : [];

    const others = [
      ...(main ? [main] : []),
      ...questions.filter((each) => !each.equals(id)),
    ];

    return [
      { id, until: null },
      ...others.map((each) => ({
        id: each,
        until: chat.findsFromElsewhereUntil,
      })),
    ];
  }
}
