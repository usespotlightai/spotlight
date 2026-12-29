import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Artifact } from '@work/domain/aggregates/artifact.aggregate';
import { ArtifactAudience } from '@work/domain/value-objects/artifact-audience.vo';
import { ArtifactId } from '@work/domain/value-objects/artifact-id.vo';
import { ArtifactTitle } from '@work/domain/value-objects/artifact-title.vo';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';

export const PUBLISHED_AT = new Date('2026-12-27T09:00:00.000Z');

export const ADA = UserId.of('user_ada');
export const BEA = UserId.of('user_bea');

export const fileNamed = (
  id: string,
  name = 'notes.md',
  contentType = 'text/markdown',
): Attachment => Attachment.of({ id, name, contentType, size: 5 });

export const anArtifact = (
  over: {
    readonly id?: string;
    readonly audience?: ArtifactAudience;
    readonly file?: Attachment;
    readonly title?: string;
  } = {},
): Artifact =>
  Artifact.publish({
    id: ArtifactId.of(over.id ?? 'artifact_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    chatId: ChatId.of('chat_1'),
    agent: AgentId.of('agent_1'),
    title: ArtifactTitle.of(over.title ?? 'Release notes'),
    audience: over.audience ?? ArtifactAudience.only(ADA),
    file: over.file ?? fileNamed('file_1'),
    runId: RunId.of('run_1'),
    at: PUBLISHED_AT,
  });
