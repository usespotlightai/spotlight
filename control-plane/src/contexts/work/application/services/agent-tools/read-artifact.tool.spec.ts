import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type {
  ArtifactReaderPort,
  ArtifactRecord,
} from '@work/application/ports/artifact-reader.port';
import type { ChatToolExtensionContext } from '@work/application/ports/chat-tool-extensions.port';
import { ReadArtifactTool } from '@work/application/services/agent-tools/read-artifact.tool';
import {
  ADA,
  BEA,
  PUBLISHED_AT,
} from '@work/domain/aggregates/artifact.fake-spec';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { describe, expect, it, vi } from 'vitest';

const JUNO = AgentId.of('agent_juno');
const CONTINUING = ChatScope.thread(JUNO, MessagePosition.of(1));

const record = (
  title: string,
  readerId: string | null = null,
  name = 'scripts.html',
  contentType = 'text/html',
  size = 20,
): ArtifactRecord => ({
  id: title,
  workspaceId: 'ws_1',
  teamId: 'team_1',
  chatId: 'chat_1',
  agentId: JUNO.value,
  title,
  readerId,
  versions: [2, 1].map((number) => ({
    number,
    file: { id: `${title}_${number}`, name, contentType, size },
    runId: 'run_1',
    publishedAt: PUBLISHED_AT,
  })),
});

const reading = (scope = ChatScope.main(JUNO), main: string | null = null) => {
  const open = vi.fn(
    async (_workspace: unknown, file: { id: { value: string } }) => ({
      bytes: new TextEncoder().encode(`text of ${file.id.value}`),
      contentType: 'text/html',
    }),
  );
  const tool = new ReadArtifactTool(
    {
      find: async () =>
        partial<Chat>({
          id: ChatId.of('chat_1'),
          teamId: TeamId.of('team_1'),
          startedBy: scope.isShared ? null : ADA,
          scope,
        }),
    },
    { mainOf: async () => (main === null ? null : ChatId.of(main)) },
    partial<ArtifactReaderPort>({
      ofAgent: async () => [
        { ...record('Scripts', null, 'elsewhere.html'), chatId: 'chat_2' },
        record('Scripts'),
        record('Notes', ADA.value),
        record('Diary', BEA.value),
        record('Logo', null, 'logo.png', 'image/png'),
        record('Dump', null, 'dump.txt', 'text/plain', 600_000),
      ],
    }),
    { open },
  );
  const call = (title?: string) =>
    tool.call(
      partial<ChatToolExtensionContext>({
        chatId: 'chat_1',
        agentId: JUNO.value,
        runId: 'run_1',
      }),
      title === undefined ? {} : { title },
    );

  return { call };
};

const titles = (listed: unknown) =>
  JSON.stringify(listed).match(/(?<="title":")[^"]+/g);

describe('read-artifact', () => {
  it('reads the newest version, of the one published here first', async () => {
    await expect(reading().call(' Scripts ')).resolves.toEqual({
      title: 'Scripts',
      version: 2,
      file: 'scripts.html',
      publishedHere: true,
      text: 'text of Scripts_2',
    });
  });

  it('reads that of the main chat first, in a thread that continues it', async () => {
    await expect(
      reading(CONTINUING, 'chat_2').call('Scripts'),
    ).resolves.toMatchObject({
      publishedHere: true,
      file: 'elsewhere.html',
    });
  });

  it.each([
    [
      'the main chat',
      ChatScope.main(JUNO),
      ['Scripts', 'Logo', 'Dump', 'Scripts'],
    ],
    [
      'the private chat of Ada',
      ChatScope.private(JUNO),
      ['Scripts', 'Notes', 'Logo', 'Dump', 'Scripts'],
    ],
    [
      'a thread of another service',
      ChatScope.thread(JUNO),
      ['Scripts', 'Notes', 'Diary', 'Logo', 'Dump'],
    ],
  ])('lists in %s what its readers can open', async (_in, scope, listed) => {
    expect(titles(await reading(scope).call())).toEqual(listed);
  });

  it.each([
    ['Diary', 'found no artifact with this title'],
    ['Logo', 'can only read text'],
    ['Dump', 'too large'],
  ])('refuses to read %s: %s', async (title, because) => {
    await expect(reading().call(title)).rejects.toThrow(because);
  });
});
