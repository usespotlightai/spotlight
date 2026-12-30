import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  DeleteArtifactCommand,
  PublishArtifactCommand,
  ShareArtifactCommand,
} from '@work/application/commands/artifact.commands';
import { DeleteArtifactHandler } from '@work/application/commands/handlers/delete-artifact.handler';
import { PublishArtifactHandler } from '@work/application/commands/handlers/publish-artifact.handler';
import { ShareArtifactHandler } from '@work/application/commands/handlers/share-artifact.handler';
import { ArtifactLoader } from '@work/application/services/artifact-loader.service';
import type { FilesLoader } from '@work/application/services/files-loader.service';
import type { RunWork } from '@work/application/services/run-work';
import type { RunWorks } from '@work/application/services/run-works.service';
import { workAccessSeeing } from '@work/application/services/work-access.fake-spec';
import type { Artifact } from '@work/domain/aggregates/artifact.aggregate';
import {
  ADA,
  anArtifact,
  BEA,
  fileNamed,
  PUBLISHED_AT,
} from '@work/domain/aggregates/artifact.fake-spec';
import { withoutAgent } from '@work/domain/aggregates/chat-without-agent.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ArtifactRepository } from '@work/domain/repositories/artifact.repository';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ArtifactAudience } from '@work/domain/value-objects/artifact-audience.vo';
import type { ArtifactTitle } from '@work/domain/value-objects/artifact-title.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import type { UnattendedLimit } from '@work/domain/value-objects/unattended-limit';
import { describe, expect, it, vi } from 'vitest';

const AGENT = AgentId.of('agent_1');
const TRANSACTION = {
  inTransaction: async <T>(work: () => Promise<T>): Promise<T> => work(),
};

const mainChat = () =>
  Chat.openMain({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    agent: AGENT,
    title: ChatTitle.of('Juno'),
    now: PUBLISHED_AT,
    newId: () => 'chat_1',
  });

const threadChat = () =>
  Chat.startThread({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    agent: AGENT,
    startedFrom: MessagePosition.of(3),
    startedBy: ADA,
    harness: HarnessId.of('claude-code'),
    body: ChatMessageBody.of('Add a line to it'),
    lines: [],
    now: PUBLISHED_AT,
    newId: () => 'chat_1',
  });

const privateChat = () =>
  Chat.start({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    startedBy: ADA,
    agent: AGENT,
    harness: HarnessId.of('claude-code'),
    body: ChatMessageBody.of('Hello'),
    lines: [],
    now: PUBLISHED_AT,
    newId: () => 'chat_1',
  });

const stored = (existing: Artifact | null = null) => ({
  add: vi.fn(async (_artifact: Artifact) => {}),
  save: vi.fn(async (_artifact: Artifact) => {}),
  remove: vi.fn(async (_artifact: Artifact) => {}),
  titled: vi.fn(async (_chat: ChatId, _title: ArtifactTitle) => existing),
  find: async () => existing,
});

const publishing = (
  over: {
    readonly chat?: Chat | null;
    readonly existing?: Artifact;
    readonly leased?: boolean;
    readonly inChat?: boolean;
    readonly limit?: UnattendedLimit;
    readonly file?: string;
  } = {},
) => {
  const artifacts = stored(over.existing ?? null);
  const takenIn = vi.fn(async () => {});
  const mark = vi.fn(async () => {});
  const work = partial<RunWork>({
    artifactSource:
      over.inChat === false
        ? null
        : {
            chatId: ChatId.of('chat_1'),
            limit: over.limit ?? null,
          },
  });
  const handler = new PublishArtifactHandler(
    partial<RunWorks>({
      workLeasedBy: async () => (over.leased === false ? null : work),
    }),
    partial<ChatRepository>({
      findUnchanging: async () =>
        over.chat === undefined ? mainChat() : over.chat,
    }),
    { mainOf: async () => ChatId.of('chat_main') },
    partial<ArtifactRepository>(artifacts),
    partial<FilesLoader>({
      uploadedBy: async () => [fileNamed(over.file ?? 'file_2', 'plan.md')],
      takenIn,
    }),
    { generate: () => 'artifact_2' },
    { now: () => PUBLISHED_AT, sleep: async () => {} },
    TRANSACTION,
    { mark },
  );

  return {
    mark,
    artifacts,
    takenIn,
    publish: (title: string | null = 'Release notes') =>
      handler.execute(
        new PublishArtifactCommand(
          'run_1',
          'runner_1',
          title,
          over.file ?? 'file_2',
        ),
      ),
  };
};

describe('PublishArtifactHandler', () => {
  it('publishes for the team from the chat of the team', async () => {
    const { publish, artifacts, takenIn } = publishing();

    await expect(publish()).resolves.toEqual({
      title: 'Release notes',
      version: 1,
      sharedWithTeam: true,
    });
    expect(artifacts.add).toHaveBeenCalledOnce();
    expect(takenIn).toHaveBeenCalledOnce();
  });

  it('marks the run before it stores anything', async () => {
    const { publish, artifacts, mark } = publishing();

    await publish();

    expect(mark).toHaveBeenCalledWith(RunId.of('run_1'), 'artifact');
    expect(mark.mock.invocationCallOrder[0]).toBeLessThan(
      artifacts.add.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('publishes for the person from their private chat', async () => {
    const { publish, artifacts } = publishing({ chat: privateChat() });

    await expect(publish()).resolves.toMatchObject({ sharedWithTeam: false });
    expect(artifacts.add.mock.calls[0]?.[0].audience.person).toEqual(ADA);
  });

  it('publishes from a thread of the main chat into the main chat', async () => {
    const { publish, artifacts } = publishing({ chat: threadChat() });

    await publish();

    expect(artifacts.titled.mock.calls[0]?.[0].value).toBe('chat_main');
    expect(artifacts.add.mock.calls[0]?.[0].chatId.value).toBe('chat_main');
  });

  it('takes the name of the file as the title when it gets none', async () => {
    await expect(publishing().publish(null)).resolves.toMatchObject({
      title: 'plan.md',
    });
  });

  it('adds a version to the artifact with the same title', async () => {
    const { publish, artifacts } = publishing({ existing: anArtifact() });

    await expect(publish()).resolves.toMatchObject({ version: 2 });
    expect(artifacts.save).toHaveBeenCalledOnce();
    expect(artifacts.add).not.toHaveBeenCalled();
  });

  it('answers a request sent twice with the version it made', async () => {
    const { publish, artifacts, takenIn } = publishing({
      existing: anArtifact(),
      file: 'file_1',
    });

    await expect(publish()).resolves.toMatchObject({ version: 1 });
    expect(artifacts.save).not.toHaveBeenCalled();
    expect(takenIn).not.toHaveBeenCalled();
  });

  it('knows no run that the runner does not hold', async () => {
    await expect(publishing({ leased: false }).publish()).resolves.toBeNull();
  });

  it.each([
    ['a run outside a chat', { inChat: false }],
    ['a chat without an agent', { chat: withoutAgent(privateChat()) }],
    ['a chat that was deleted', { chat: null }],
    [
      'a run that an outside event started',
      { limit: 'woken-from-outside' as const },
    ],
    ['a run that only looks back', { limit: 'only-looks-back' as const }],
  ])('refuses %s', async (_what, over) => {
    const { publish, artifacts } = publishing(over);

    await expect(publish()).rejects.toThrow(ApplicationError);
    expect(artifacts.add).not.toHaveBeenCalled();
  });
});

describe('sharing and deleting an artifact', () => {
  const opened = (artifact: Artifact | null) => {
    const artifacts = stored(artifact);
    const repository = partial<ArtifactRepository>(artifacts);
    const loader = new ArtifactLoader(
      repository,
      workAccessSeeing(() => true, { members: [ADA, BEA] }),
    );

    return {
      artifacts,
      share: (by: UserId, team = 'team_1') =>
        new ShareArtifactHandler(loader, repository, TRANSACTION).execute(
          new ShareArtifactCommand(team, 'artifact_1', by.value),
        ),
      remove: (by: UserId) =>
        new DeleteArtifactHandler(loader, repository, TRANSACTION).execute(
          new DeleteArtifactCommand('team_1', 'artifact_1', by.value),
        ),
    };
  };
  const shared = () => anArtifact({ audience: ArtifactAudience.team() });

  it('shares for the person, and once', async () => {
    const own = opened(anArtifact());
    await own.share(ADA);
    expect(own.artifacts.save.mock.calls[0]?.[0].audience.isTeam).toBe(true);

    const already = opened(shared());
    await already.share(BEA);
    expect(already.artifacts.save).not.toHaveBeenCalled();
  });

  it('hides a private artifact from everybody else', async () => {
    const { share, remove, artifacts } = opened(anArtifact());

    await expect(share(BEA)).rejects.toThrow('not found');
    await expect(remove(BEA)).rejects.toThrow('not found');
    await expect(share(ADA, 'team_2')).rejects.toThrow('not found');
    expect(artifacts.remove).not.toHaveBeenCalled();
  });

  it('lets the person delete a private artifact, and any member one of the team', async () => {
    const own = opened(anArtifact());
    await own.remove(ADA);
    expect(own.artifacts.remove).toHaveBeenCalledOnce();

    const team = opened(shared());
    await team.remove(BEA);
    expect(team.artifacts.remove).toHaveBeenCalledOnce();
  });

  it('knows no artifact that is gone', async () => {
    await expect(opened(null).remove(ADA)).rejects.toThrow('not found');
  });
});
