import { ArrivalLedger } from '@notifications/domain/aggregates/arrival-ledger.aggregate';
import {
  announcedColumnsOf,
  announcedIn,
} from '@notifications/infrastructure/persistence/drizzle/last-version-rows';
import type { InboxAnnouncementRow } from '@notifications/infrastructure/persistence/drizzle/schemas/arrival-ledger.schema';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOON = new Date('2026-12-28T12:00:00.000Z');
const at = (minutes: number) => new Date(NOON.getTime() + minutes * 60_000);

const counted = (
  announced: InboxAnnouncementRow[],
  item: { askedAt: Date; toldAt: Date; movedAt: Date },
): number =>
  ArrivalLedger.rehydrate({
    workspaceId: WorkspaceId.of('ws_1'),
    watching: ['ada/team_1'],
    announced: announcedIn({ announced, announcedOpened: [] }),
    sightedAt: at(5),
    sightedFrom: 3,
    recount: null,
    version: 6,
  })
    .sighted({
      people: [
        {
          person: UserId.of('ada'),
          teams: [TeamId.of('team_1')],
          seesWorkspace: false,
        },
      ],
      sightings: [
        {
          ...item,
          person: UserId.of('ada'),
          teamId: TeamId.of('team_1'),
          itemId: 'task_1:0',
          kind: 'task',
          title: 'Fix the queue',
          summary: null,
          asks: true,
          opened: false,
          openedAt: null,
          standsIn: false,
        },
      ],
      readFrom: 6,
      readAt: at(6),
    })
    .pullEvents().length;

const later = (...times: Date[]): string =>
  new Date(Math.max(...times.map(Number))).toISOString();

// The server that wrote the last note has a clock behind that of the one that noted the failure.
describe.each([
  ['asked first', { askedAt: at(0), toldAt: at(4), movedAt: at(1) }],
  ['asked by a clock ahead', { askedAt: at(3), toldAt: at(4), movedAt: at(1) }],
])('a failure that is told, below a question that %s', (_what, item) => {
  const [told] = announcedColumnsOf([
    { ...item, person: 'ada', itemId: 'task_1:0', opened: false },
  ]).announced;
  const { person, itemId } = told;
  const lastAskedAt = item.askedAt.toISOString();

  it.each([
    [
      'of the last version stores the ledger',
      { person, itemId, askedAt: told.askedAt },
    ],
    [
      'of the version between stores the ledger',
      { person, itemId, askedAt: told.askedAt, lastAskedAt },
    ],
    [
      'of the last version counts',
      { person, itemId, askedAt: item.movedAt.toISOString() },
    ],
    [
      'of the version between counts',
      {
        person,
        itemId,
        askedAt: later(item.askedAt, item.movedAt),
        lastAskedAt,
      },
    ],
  ])('is not told again after a server %s', (_which, row) => {
    expect(counted([row], item)).toBe(0);
  });

  it('is followed by one that is told, whichever server counted in between', () => {
    const next = { ...item, toldAt: at(5), movedAt: at(5) };

    expect(counted([told], next)).toBe(1);
    expect(
      counted(
        [
          {
            person,
            itemId,
            askedAt: later(item.askedAt, item.movedAt),
            lastAskedAt,
          },
        ],
        next,
      ),
    ).toBe(1);
  });
});
