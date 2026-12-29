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

const readBy = async (actors: readonly UserId[], since: string | null) => {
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
        teamsJoined: new Map([...teams].map((each) => [each, new Date(0)])),
        teamActors: new Map([['team_1', TeamActors.of(actors)]]),
        isAdmin: false,
      }),
    }),
    // The colleagues it was given, in letters that a position may have.
    partial<ContentHashPort>({
      sha256: (text) =>
        [LEON, MAYA]
          .map(({ value }) => (text.includes(value) ? 'a' : 'b'))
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
});
