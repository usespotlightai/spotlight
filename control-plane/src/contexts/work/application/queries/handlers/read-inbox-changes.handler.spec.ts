import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ContentHashPort } from '@work/application/ports/content-hash.port';
import type { InboxReaderPort } from '@work/application/ports/inbox-reader.port';
import type { WorkChangesPort } from '@work/application/ports/work-changes.port';
import { ReadInboxChangesHandler } from '@work/application/queries/handlers/read-inbox-changes.handler';
import { ReadInboxChangesQuery } from '@work/application/queries/read-inbox-changes.query';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { TeamActors } from '@work/domain/value-objects/team-actors.vo';
import { describe, expect, it } from 'vitest';

const LEON = UserId.of('user_leon');
const MAYA = UserId.of('user_maya');

const REJOINED = new Date('2026-12-01T09:00:00.000Z');

const readBy = async (
  actors: readonly UserId[],
  since: string | null,
  joined = new Date(0),
) => {
  const teams = new Set(['team_1']);
  const read = await new ReadInboxChangesHandler(
    partial<InboxReaderPort>({ openAbout: async () => [] }),
    partial<WorkChangesPort>({
      inWorkspace: async () => ({
        sequences: [9],
        layout: 'ab12',
        touched: {
          taskIds: ['task_1'],
          runIds: [],
          chatIds: [],
          noticeIds: [],
          links: false,
        },
      }),
    }),
    partial<WorkAccess>({
      inboxOf: async (_slug, viewer) => ({
        workspaceId: 'ws_1',
        viewer,
        teamsSeen: teams,
        teamsActedOn: teams,
        teamsJoined: new Map([...teams].map((each) => [each, joined])),
        teamActors: new Map([['team_1', TeamActors.of(actors)]]),
        isAdmin: false,
      }),
    }),
    // What it was given, in letters that a position may have.
    partial<ContentHashPort>({
      sha256: (text) =>
        [LEON.value, MAYA.value, ` ${+REJOINED}`]
          .map((each) => (text.includes(each) ? 'a' : 'b'))
          .join(''),
    }),
  ).execute(new ReadInboxChangesQuery('acme', 'user_ada', since));

  if (!read) {
    throw new Error('The inbox is not there');
  }

  return read;
};

describe('ReadInboxChangesHandler', () => {
  it('reads what changed while the same people can act, and the whole inbox once a colleague no longer can', async () => {
    const { position } = await readBy([LEON, MAYA], null);

    expect(await readBy([MAYA, LEON], position)).toMatchObject({
      whole: false,
      removed: ['task:task_1'],
    });
    expect(await readBy([LEON], position)).toMatchObject({ whole: true });
  });

  it('reads the whole inbox once the person joined a team again', async () => {
    const { position } = await readBy([LEON], null);

    expect(await readBy([LEON], position)).toMatchObject({ whole: false });
    expect(await readBy([LEON], position, REJOINED)).toMatchObject({
      whole: true,
    });
  });
});
