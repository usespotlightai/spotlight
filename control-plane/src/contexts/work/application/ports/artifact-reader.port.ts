import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { ArtifactId } from '@work/domain/value-objects/artifact-id.vo';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';

export const ARTIFACT_READER = Symbol('ARTIFACT_READER');

interface ArtifactFileRecord {
  readonly id: string;
  readonly name: string;
  readonly contentType: string;
  readonly size: number;
}

interface ArtifactVersionRecord {
  readonly number: number;
  readonly file: ArtifactFileRecord;
  readonly runId: string;
  readonly publishedAt: Date;
}

export interface ArtifactRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly teamId: string;
  readonly chatId: string;
  readonly agentId: string | null;
  readonly title: string;
  // The one person who can open it. Null when its team can.
  readonly readerId: string | null;
  // Newest first.
  readonly versions: readonly ArtifactVersionRecord[];
}

export interface ArtifactReaderPort {
  find(id: ArtifactId): Promise<ArtifactRecord | null>;

  // The one with the newest version first.
  ofAgent(teamId: TeamId, agentId: AgentId): Promise<ArtifactRecord[]>;

  ofChat(teamId: TeamId, chatId: ChatId): Promise<ArtifactRecord[]>;
}
