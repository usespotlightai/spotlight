import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import {
  ArrivalLedger,
  type ArrivalLedgerSnapshot,
} from '@notifications/domain/aggregates/arrival-ledger.aggregate';
import {
  ARRIVAL_LEDGER_REPOSITORY,
  type ArrivalLedgerRepository,
} from '@notifications/domain/repositories/arrival-ledger.repository';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import * as schema from './support/schema';

const NOON = new Date('2026-12-28T12:00:00.000Z');
const LATER = new Date('2026-12-28T12:05:00.000Z');

const announcement = (itemId: string, askedAt: Date, opened: boolean) => ({
  person: 'ada',
  itemId,
  askedAt,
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
      { person: 'ada', itemId: 'unopened', askedAt: NOON.toISOString() },
    ]);
  });

  it('takes no version from before the count of an older server, and keeps what was opened', async () => {
    const workspaceId = await counted();
    await countedByAnOlderServer(workspaceId);

    expect(await found(workspaceId)).toEqual({
      announced: [
        announcement('came back', LATER, false),
        announcement('opened', NOON, true),
      ],
      sightedFrom: null,
    });
  });
});
