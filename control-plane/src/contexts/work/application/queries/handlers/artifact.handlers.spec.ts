import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ArtifactLinksPort } from '@work/application/ports/artifact-links.port';
import type {
  ArtifactReaderPort,
  ArtifactRecord,
} from '@work/application/ports/artifact-reader.port';
import type { AttachmentStorePort } from '@work/application/ports/attachment-store.port';
import {
  LinkArtifactContentQuery,
  ListArtifactsQuery,
  OpenArtifactContentQuery,
  ReadArtifactQuery,
} from '@work/application/queries/artifact.queries';
import { LinkArtifactContentHandler } from '@work/application/queries/handlers/link-artifact-content.handler';
import { ListArtifactsHandler } from '@work/application/queries/handlers/list-artifacts.handler';
import { OpenArtifactContentHandler } from '@work/application/queries/handlers/open-artifact-content.handler';
import { ReadArtifactHandler } from '@work/application/queries/handlers/read-artifact.handler';
import { ArtifactViewing } from '@work/application/services/artifact-viewing.service';
import { workAccessSeeing } from '@work/application/services/work-access.fake-spec';
import {
  ADA,
  BEA,
  PUBLISHED_AT,
} from '@work/domain/aggregates/artifact.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const record = (id: string, reader: UserId | null): ArtifactRecord => ({
  id,
  workspaceId: 'ws_1',
  teamId: 'team_1',
  chatId: 'chat_1',
  agentId: 'agent_1',
  title: id,
  readerId: reader?.value ?? null,
  versions: [
    {
      number: 1,
      file: {
        id: `file_${id}`,
        name: 'page.html',
        contentType: 'text/html',
        size: 3,
      },
      runId: 'run_1',
      publishedAt: PUBLISHED_AT,
    },
  ],
});

const RECORDS = [record('team', null), record('ada', ADA), record('bea', BEA)];

const seeing = (members = [ADA, BEA]) => {
  const reader = partial<ArtifactReaderPort>({
    find: async (id) => RECORDS.find((each) => each.id === id.value) ?? null,
    ofAgent: async () => RECORDS,
    ofChat: async () => RECORDS.slice(0, 1),
  });

  return {
    reader,
    viewing: new ArtifactViewing(
      reader,
      workAccessSeeing(() => true, { members }),
    ),
  };
};

const LINKS: ArtifactLinksPort = {
  sign: (link) => ({
    url: `/${link.artifactId}/${link.version}/${link.viewerId}/${link.download}`,
    expiresAt: PUBLISHED_AT,
  }),
  open: (token) =>
    token === 'bad'
      ? null
      : {
          artifactId: token,
          version: 1,
          viewerId: ADA.value,
          download: false,
        },
};

describe('reading artifacts', () => {
  it('lists the artifacts of the team and the person’s own', async () => {
    const { reader, viewing } = seeing();
    const listed = async (of: ListArtifactsQuery['of'], viewer: UserId) =>
      (
        await new ListArtifactsHandler(reader, viewing).execute(
          new ListArtifactsQuery('team_1', viewer.value, of),
        )
      ).map((each) => [each.id, each.sharedWithTeam]);

    expect(await listed({ kind: 'agent', agentId: 'agent_1' }, ADA)).toEqual([
      ['team', true],
      ['ada', false],
    ]);
    expect(await listed({ kind: 'chat', chatId: 'chat_1' }, BEA)).toEqual([
      ['team', true],
    ]);
  });

  it('reads one, and none of another team or person', async () => {
    const read = (id: string, team = 'team_1') =>
      new ReadArtifactHandler(seeing().viewing).execute(
        new ReadArtifactQuery(team, id, ADA.value),
      );

    expect((await read('ada'))?.versions[0]?.format).toBe('page');
    expect(await read('bea')).toBeNull();
    expect(await read('ada', 'team_2')).toBeNull();
    expect(await read('gone')).toBeNull();
  });

  it('links the content of a version for the person who asked', async () => {
    const link = (id: string, version: number) =>
      new LinkArtifactContentHandler(seeing().viewing, LINKS).execute(
        new LinkArtifactContentQuery('team_1', id, version, ADA.value),
      );

    expect(await link('ada', 1)).toEqual({
      format: 'page',
      url: '/ada/1/user_ada/false',
      downloadUrl: '/ada/1/user_ada/true',
      expiresAt: PUBLISHED_AT,
    });
    expect(await link('ada', 2)).toBeNull();
    expect(await link('bea', 1)).toBeNull();
  });

  it('opens the content of a link while its person can open the artifact', async () => {
    const open = vi.fn(async () => ({
      bytes: new Uint8Array([1, 2, 3]),
      contentType: 'text/html',
    }));
    const content = (token: string, members = [ADA]) =>
      new OpenArtifactContentHandler(
        LINKS,
        seeing(members).viewing,
        partial<AttachmentStorePort>({ open }),
      ).execute(new OpenArtifactContentQuery(token));

    expect(await content('team')).toMatchObject({
      format: 'page',
      fileName: 'page.html',
      download: false,
    });
    open.mockClear();
    expect(await content('team', [])).toBeNull();
    expect(await content('bad')).toBeNull();
    expect(await content('gone')).toBeNull();
    expect(open).not.toHaveBeenCalled();
  });
});
