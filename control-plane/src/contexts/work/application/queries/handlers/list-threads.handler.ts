import type { Page } from '@shared-kernel/application/dto/page.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ChatSummaryDto } from '@work/application/dto/chat.dto';
import type { ChatReaderPort } from '@work/application/ports/chat-reader.port';
import type { ListThreadsQuery } from '@work/application/queries/chat.queries';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';

/** The threads of an agent with its team. Null for one who does not read them. */
export class ListThreadsHandler implements QueryHandlerPort<
  ListThreadsQuery,
  Page<ChatSummaryDto> | null
> {
  constructor(
    private readonly access: WorkAccess,
    private readonly chats: ChatReaderPort,
  ) {}

  async execute(query: ListThreadsQuery): Promise<Page<ChatSummaryDto> | null> {
    try {
      const teamId = TeamId.of(query.teamId);
      const agentId = AgentId.of(query.agentId);
      const viewer = UserId.of(query.viewerId);
      const opens = await this.access.opensChat(
        { startedBy: null, scope: ChatScope.thread(agentId), teamId },
        viewer,
      );

      return opens
        ? await this.chats.threadsOf(teamId, agentId, viewer, query.page)
        : null;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
