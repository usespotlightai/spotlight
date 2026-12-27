import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { DiscardArtifactFiles } from '@work/application/events/handlers/discard-artifact-files.handler';
import { LetGoArtifacts } from '@work/application/events/handlers/let-go-artifacts.handler';
import type { Artifact } from '@work/domain/aggregates/artifact.aggregate';
import { anArtifact } from '@work/domain/aggregates/artifact.fake-spec';
import { ArtifactDeleted } from '@work/domain/events/artifact-deleted.event';
import type { ArtifactRepository } from '@work/domain/repositories/artifact.repository';
import { ArtifactAudience } from '@work/domain/value-objects/artifact-audience.vo';
import { ArtifactId } from '@work/domain/value-objects/artifact-id.vo';
import { AttachmentId } from '@work/domain/value-objects/attachment-id.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { describe, expect, it, vi } from 'vitest';

const letting = () => {
  const own = anArtifact({ id: 'own' });
  const team = anArtifact({ id: 'team', audience: ArtifactAudience.team() });
  // One that is gone already, as on a second delivery.
  const ids = async () => [own.id, team.id, ArtifactId.of('gone')];
  const saved: Artifact[] = [];
  const removed: Artifact[] = [];

  return {
    saved: () => saved.map((each) => [each.id.value, each.agent]),
    removed: () => removed.map((each) => each.id.value),
    handler: new LetGoArtifacts(
      partial<ArtifactRepository>({
        idsOfAgent: ids,
        idsOfChat: ids,
        idsOfTeam: ids,
        find: async (id) =>
          [own, team].find((each) => each.id.equals(id)) ?? null,
        save: async (artifact) => void saved.push(artifact),
        remove: async (artifact) => void removed.push(artifact),
      }),
      { inTransaction: (work) => work() },
    ),
  };
};

describe('LetGoArtifacts', () => {
  it('deletes the private artifacts of a deleted chat', async () => {
    const { handler, removed, saved } = letting();

    await handler.ofChat(ChatId.of('chat_1'));

    expect(removed()).toEqual(['own']);
    expect(saved()).toEqual([]);
  });

  it('deletes the team artifacts of a deleted agent, and leaves private ones to their person', async () => {
    const { handler, removed, saved } = letting();

    await handler.ofAgent(AgentId.of('agent_1'));

    expect(removed()).toEqual(['team']);
    expect(saved()).toEqual([['own', null]]);
  });

  it('deletes every artifact of a deleted team', async () => {
    const { handler, removed } = letting();

    await handler.ofTeam(TeamId.of('team_1'));

    expect(removed()).toEqual(['own', 'team']);
  });
});

describe('DiscardArtifactFiles', () => {
  it('discards every file of the deleted artifact', async () => {
    const discard = vi.fn(async () => {});
    const files = [AttachmentId.of('file_1'), AttachmentId.of('file_2')];

    await new DiscardArtifactFiles({ discard }).on(
      new ArtifactDeleted(
        ArtifactId.of('artifact_1'),
        WorkspaceId.of('ws_1'),
        TeamId.of('team_1'),
        null,
        files,
      ),
    );

    expect(discard).toHaveBeenCalledWith(WorkspaceId.of('ws_1'), files);
  });
});
