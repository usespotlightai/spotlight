import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ArtifactDto } from '@work/application/dto/artifact.dto';
import type { ArtifactReaderPort } from '@work/application/ports/artifact-reader.port';
import type { ListArtifactsQuery } from '@work/application/queries/artifact.queries';
import { artifactDtoOf } from '@work/application/services/artifact-dto';
import type { ArtifactViewing } from '@work/application/services/artifact-viewing.service';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';

export class ListArtifactsHandler implements QueryHandlerPort<
  ListArtifactsQuery,
  ArtifactDto[]
> {
  constructor(
    private readonly artifacts: ArtifactReaderPort,
    private readonly viewing: ArtifactViewing,
  ) {}

  async execute(query: ListArtifactsQuery): Promise<ArtifactDto[]> {
    try {
      const teamId = TeamId.of(query.teamId);
      const found =
        query.of.kind === 'agent'
          ? await this.artifacts.ofAgent(teamId, AgentId.of(query.of.agentId))
          : await this.artifacts.ofChat(teamId, ChatId.of(query.of.chatId));

      return (
        await this.viewing.among(found, teamId, UserId.of(query.viewerId))
      ).map(artifactDtoOf);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
