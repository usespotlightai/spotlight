import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ChatDto } from '@work/application/dto/chat.dto';
import type { ChatReaderPort } from '@work/application/ports/chat-reader.port';
import type { ReadMainChatQuery } from '@work/application/queries/chat.queries';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';

export class ReadMainChatHandler implements QueryHandlerPort<
  ReadMainChatQuery,
  ChatDto | null
> {
  constructor(
    private readonly chats: ChatReaderPort,
    private readonly access: WorkAccess,
  ) {}

  async execute(query: ReadMainChatQuery): Promise<ChatDto | null> {
    try {
      const teamId = TeamId.of(query.teamId);
      const agentId = AgentId.of(query.agentId);
      const viewer = UserId.of(query.viewerId);
      const opens = await this.access.opensChat(
        { startedBy: null, scope: ChatScope.main(agentId), teamId },
        viewer,
      );
      const chatId = opens ? await this.chats.mainOf(teamId, agentId) : null;

      return chatId ? await this.chats.read(teamId, chatId, viewer) : null;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
