import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { JsonValue } from '@shared-kernel/domain/json-value';
import type {
  ChatToolDeclaration,
  ChatToolExtensionContext,
  ChatToolOffer,
} from '@work/application/ports/chat-tool-extensions.port';
import {
  AgentTool,
  type AgentToolContext,
  type AgentToolInputs,
  textInput,
} from '@work/application/services/agent-tools/agent-tool';
import { rereadingChatOnConflict } from '@work/application/services/rereading-chat-on-conflict';
import { UnknownChatError } from '@work/domain/exceptions/unknown-chat.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';

const NOT_OFFERED: ChatToolOffer = { offered: false, briefing: null };

export class TitleThreadTool extends AgentTool {
  readonly declaration: ChatToolDeclaration = {
    tool: 'title-thread',
    description: 'Give this conversation its title. Works once.',
    // It changes nothing outside this conversation, so a run that only reads has it too.
    readOnly: true,
    inputs: [
      textInput(
        'title',
        'What the conversation is about, in two to six words',
        { required: true },
      ),
    ],
  };

  constructor(
    private readonly chats: Pick<ChatRepository, 'find' | 'save'>,
    private readonly transaction: TransactionPort,
  ) {
    super();
  }

  override async offerFor(
    context: ChatToolExtensionContext,
  ): Promise<ChatToolOffer> {
    const chat = await this.chats.find(ChatId.of(context.chatId));

    return chat?.awaitsTitle === true ? super.offerFor(context) : NOT_OFFERED;
  }

  protected override briefed(): Promise<string> {
    return Promise.resolve(
      [
        '## Give this conversation a title',
        'Your team finds this conversation by its title, and it has none of its own yet. Before you do anything else, give it one in two to six words, in the language that their first message is written in. Do not tell them about it.',
        '```\nspotlight tools call title-thread --title "…"\n```',
      ].join('\n\n'),
    );
  }

  protected async use(
    context: AgentToolContext,
    inputs: AgentToolInputs,
  ): Promise<JsonValue> {
    const title = ChatTitle.fromMarkdown(this.required(inputs, 'title'));

    await rereadingChatOnConflict(() =>
      this.transaction.inTransaction(async () => {
        const chat = await this.chats.find(ChatId.of(context.chatId));

        if (!chat) {
          throw new UnknownChatError(context.chatId);
        }

        await this.chats.save(chat.titled(title));
      }),
    );

    return { title: title.value };
  }
}
