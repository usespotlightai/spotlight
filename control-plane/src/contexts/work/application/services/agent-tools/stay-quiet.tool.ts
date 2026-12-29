import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { JsonValue } from '@shared-kernel/domain/json-value';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { ChatToolDeclaration } from '@work/application/ports/chat-tool-extensions.port';
import {
  AgentTool,
  type AgentToolContext,
  type AgentToolInputs,
  textInput,
} from '@work/application/services/agent-tools/agent-tool';
import { UnknownChatError } from '@work/domain/exceptions/unknown-chat.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';

export class StayQuietTool extends AgentTool {
  readonly declaration: ChatToolDeclaration = {
    tool: 'stay-quiet',
    description:
      'End a run that you started by yourself without a message, because there is nothing the team must know.',
    // It changes nothing outside this run, so a run that only reads has it too.
    readOnly: true,
    inputs: [
      textInput('checked', 'What you checked, in one short sentence', {
        required: true,
      }),
    ],
  };

  constructor(
    private readonly chats: ChatRepository,
    private readonly transaction: TransactionPort,
  ) {
    super();
  }

  protected async use(
    context: AgentToolContext,
    inputs: AgentToolInputs,
  ): Promise<JsonValue> {
    const checked = this.required(inputs, 'checked');

    await this.transaction.inTransaction(async () => {
      const chat = await this.chats.find(ChatId.of(context.chatId));

      if (!chat) {
        throw new UnknownChatError(context.chatId);
      }

      await this.chats.save(chat.staysQuiet(RunId.of(context.runId), checked));
    });

    return { quiet: true };
  }
}
