import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { Artifact } from '@work/domain/aggregates/artifact.aggregate';
import type { ArtifactId } from '@work/domain/value-objects/artifact-id.vo';
import type { ArtifactTitle } from '@work/domain/value-objects/artifact-title.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';

export const ARTIFACT_REPOSITORY = Symbol('ARTIFACT_REPOSITORY');

export interface ArtifactRepository {
  add(artifact: Artifact): Promise<void>;

  save(artifact: Artifact): Promise<void>;

  remove(artifact: Artifact): Promise<void>;

  find(id: ArtifactId): Promise<Artifact | null>;

  titled(chatId: ChatId, title: ArtifactTitle): Promise<Artifact | null>;

  idsOfChat(chatId: ChatId): Promise<ArtifactId[]>;

  idsOfAgent(agentId: AgentId): Promise<ArtifactId[]>;

  idsOfTeam(teamId: TeamId): Promise<ArtifactId[]>;
}
