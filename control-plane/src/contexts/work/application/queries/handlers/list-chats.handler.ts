import type { AgentsPort } from '@agents/application/ports/agents.port';
import type { Page } from '@shared-kernel/application/dto/page.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ChatSummaryDto } from '@work/application/dto/chat.dto';
import type {
  ChatReaderPort,
  ChatsWithAgent,
} from '@work/application/ports/chat-reader.port';
import type { ListChatsQuery } from '@work/application/queries/chat.queries';
import type { WorkAccess } from '@work/application/services/work-access.service';

export class ListChatsHandler implements QueryHandlerPort<
  ListChatsQuery,
  Page<ChatSummaryDto> | null
> {
  constructor(
    private readonly access: WorkAccess,
    private readonly chats: ChatReaderPort,
    private readonly agents: AgentsPort,
  ) {}

  async execute(query: ListChatsQuery): Promise<Page<ChatSummaryDto> | null> {
    try {
      const viewer = UserId.of(query.viewerId);
      const member = await this.access.seenTeam(
        TeamId.of(query.teamId),
        viewer,
      );

      if (!member) {
        return null;
      }

      return await this.chats.startedBy(
        member.teamId,
        viewer,
        query.page,
        query.search === null ? null : SearchWords.of(query.search),
        nonEmpty(query.agentId)
          ? await this.withAgent(member.teamId, AgentId.of(query.agentId))
          : null,
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  // The team's oldest agent also has the chats that name no agent.
  private async withAgent(
    teamId: TeamId,
    agentId: AgentId,
  ): Promise<ChatsWithAgent> {
    const oldest = await this.agents.oldestOfTeam(teamId);

    return { agentId, unnamedToo: oldest?.id.equals(agentId) ?? false };
  }
}
