import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import {
  ArrivalLedger,
  type ArrivalLedgerSnapshot,
} from '@notifications/domain/aggregates/arrival-ledger.aggregate';
import { ItemArrived } from '@notifications/domain/events/item-arrived.event';
import {
  ARRIVAL_LEDGER_REPOSITORY,
  type ArrivalLedgerRepository,
} from '@notifications/domain/repositories/arrival-ledger.repository';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { MemberInbox } from '@work/application/ports/member-inboxes.port';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { countedByLastVersion } from './seams/last-version-arrivals';
import { openApp } from './support/app';
import * as schema from './support/schema';

const NOON = new Date('2026-12-28T12:00:00.000Z');
const LATER = new Date('2026-12-28T12:05:00.000Z');

const announcement = (itemId: string, askedAt: Date, opened: boolean) => ({
  person: 'ada',
  itemId,
  askedAt,
  toldAt: askedAt,
  movedAt: askedAt,
  opened,
});

let app: INestApplication;
let db: DrizzleDatabase;

const ledgers = (): ArrivalLedgerRepository =>
  app.get(ARRIVAL_LEDGER_REPOSITORY);

const storedRowOf = async (workspaceId: WorkspaceId) => {
  const [row] = await db
    .select()
    .from(schema.arrivalLedger)
    .where(eq(schema.arrivalLedger.workspaceId, workspaceId.value));

  return row;
};

const counted = async (): Promise<WorkspaceId> => {
  const workspaceId = WorkspaceId.of(randomUUID());

  await ledgers().add(
    ArrivalLedger.rehydrate({
      workspaceId,
      watching: ['ada'],
      announced: [
        announcement('unopened', NOON, false),
        announcement('opened', NOON, true),
        announcement('came back', NOON, true),
      ],
      sightedAt: NOON,
      sightedFrom: 3,
      recount: null,
      version: 4,
    }),
  );

  return workspaceId;
};

// It writes the columns it knows, and announces what is unread.
const countedByAnOlderServer = (workspaceId: WorkspaceId) =>
  db
    .update(schema.arrivalLedger)
    .set({
      announced: [
        { person: 'ada', itemId: 'came back', askedAt: LATER.toISOString() },
      ],
      sightedAt: LATER,
      version: 5,
    })
    .where(eq(schema.arrivalLedger.workspaceId, workspaceId.value));

const found = async (
  workspaceId: WorkspaceId,
): Promise<Pick<ArrivalLedgerSnapshot, 'announced' | 'sightedFrom'> | null> => {
  const ledger = await ledgers().find(workspaceId);

  return (
    ledger && { announced: ledger.announced, sightedFrom: ledger.sightedFrom }
  );
};

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
}, 60_000);

afterAll(async () => {
  await app.close();
});

describe('a ledger that servers of two versions count', () => {
  it('reads back what a server of this version counted', async () => {
    expect(await found(await counted())).toEqual({
      announced: [
        announcement('unopened', NOON, false),
        announcement('opened', NOON, true),
        announcement('came back', NOON, true),
      ],
      sightedFrom: 3,
    });
  });

  it('shows an older server only what nobody has opened', async () => {
    const row = await storedRowOf(await counted());

    expect(row.announced).toEqual([
      {
        person: 'ada',
        itemId: 'unopened',
        askedAt: NOON.toISOString(),
        lastAskedAt: NOON.toISOString(),
        lastToldAt: NOON.toISOString(),
      },
    ]);
  });

  it('tells each person once of a question that got a message, however often the two count in turn', async () => {
    const workspaceId = WorkspaceId.of(randomUUID());
    const at = (minutes: number) => new Date(NOON.getTime() + minutes * 60_000);
    const told: string[] = [];
    const inboxesWith = (movedAt: Date): MemberInbox[] =>
      ['ada', 'bea'].map((personId) => ({
        personId,
        teamsSeen: ['team_1'],
        isAdmin: false,
        items: [
          {
            kind: 'task',
            id: 'task_1:0',
            teamId: 'team_1',
            title: 'Fix the queue',
            summary: null,
            unread: true,
            openedAt: null,
            seenByThem: false,
            waitsForThem: true,
            askedAt: at(0),
            toldAt: at(0),
            movedAt,
            standsIn: false,
          },
        ],
      }));
    const counted = async (minutes: number, movedAt: Date): Promise<void> => {
      const ledger = present(await ledgers().find(workspaceId));
      const sighted = ledger.sighted({
        people: ['ada', 'bea'].map((person) => ({
          person: UserId.of(person),
          teams: [TeamId.of('team_1')],
          seesWorkspace: false,
        })),
        sightings: inboxesWith(movedAt).flatMap(({ personId, items }) =>
          items.map((item) => ({
            person: UserId.of(personId),
            teamId: TeamId.of('team_1'),
            itemId: item.id,
            kind: item.kind,
            title: item.title,
            summary: item.summary,
            asks: true,
            opened: false,
            openedAt: null,
            askedAt: item.askedAt,
            toldAt: item.toldAt,
            movedAt: item.movedAt,
            standsIn: false,
          })),
        ),
        readFrom: ledger.version,
        readAt: at(minutes),
      });

      told.push(
        ...sighted
          .pullEvents()
          .flatMap((each) =>
            each instanceof ItemArrived
              ? [`${minutes}: ${each.person.value}`]
              : [],
          ),
      );
      await ledgers().save(sighted);
    };
    const countedByLast = async (minutes: number): Promise<void> => {
      const { row, told: arrivals } = countedByLastVersion(
        await storedRowOf(workspaceId),
        inboxesWith(at(3)),
        at(minutes),
      );

      told.push(...arrivals.map((each) => `${minutes}: ${each.person.value}`));
      await db
        .update(schema.arrivalLedger)
        .set({
          watching: row.watching,
          announced: row.announced,
          sightedAt: row.sightedAt,
          version: row.version,
        })
        .where(eq(schema.arrivalLedger.workspaceId, workspaceId.value));
    };

    await ledgers().add(ArrivalLedger.start(workspaceId));
    await counted(1, at(0));
    await counted(4, at(3));

    for (const round of [5, 7, 9]) {
      await countedByLast(round);
      await counted(round + 1, at(3));
    }

    expect(told).toEqual(['1: ada', '1: bea']);
  });

  // Such a server takes lastAskedAt for all there is, and writes back what it knows.
  it('keeps when it asked and when it failed apart, for a server that notes only when it asked', async () => {
    const workspaceId = WorkspaceId.of(randomUUID());
    const failed = {
      ...announcement('failed', NOON, false),
      toldAt: LATER,
      movedAt: LATER,
    };

    await ledgers().add(
      ArrivalLedger.rehydrate({
        workspaceId,
        watching: ['ada'],
        announced: [failed],
        sightedAt: LATER,
        sightedFrom: 3,
        recount: null,
        version: 4,
      }),
    );

    const [stored] = (await storedRowOf(workspaceId)).announced;

    expect(stored).toMatchObject({ lastAskedAt: NOON.toISOString() });
    expect((await found(workspaceId))?.announced).toEqual([failed]);

    await db
      .update(schema.arrivalLedger)
      .set({
        announced: [
          {
            person: 'ada',
            itemId: 'failed',
            askedAt: stored.askedAt,
            lastAskedAt: stored.lastAskedAt,
          },
        ],
      })
      .where(eq(schema.arrivalLedger.workspaceId, workspaceId.value));

    expect((await found(workspaceId))?.announced).toEqual([
      { ...failed, toldAt: null },
    ]);
  });

  it('takes no version from before the count of an older server, and keeps what was opened', async () => {
    const workspaceId = await counted();
    await countedByAnOlderServer(workspaceId);

    expect(await found(workspaceId)).toEqual({
      announced: [
        {
          ...announcement('came back', LATER, false),
          askedAt: null,
          toldAt: null,
        },
        announcement('opened', NOON, true),
      ],
      sightedFrom: null,
    });
  });
});
