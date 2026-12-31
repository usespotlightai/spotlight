import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { DeleteChatsWithoutAgentCommand } from '@work/application/commands/delete-chats-without-agent.command';
import type { ChatsWithoutAgentDto } from '@work/application/dto/chats-without-agent.dto';
import type { DeleteChatsWithoutAgent } from '@work/application/services/delete-chats-without-agent.service';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';

// The caller authorises the operator of the deployment. This handler does no permission check.
export class DeleteChatsWithoutAgentHandler implements CommandHandlerPort<
  DeleteChatsWithoutAgentCommand,
  ChatsWithoutAgentDto
> {
  constructor(private readonly deleting: DeleteChatsWithoutAgent) {}

  async execute(
    command: DeleteChatsWithoutAgentCommand,
  ): Promise<ChatsWithoutAgentDto> {
    try {
      return await this.deleting.page({
        after: nonEmpty(command.after) ? ChatId.of(command.after) : null,
        limit: command.limit,
        deletes: command.deletes,
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
