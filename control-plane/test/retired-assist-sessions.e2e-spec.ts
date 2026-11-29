import { randomUUID } from 'node:crypto';

import { AssistSessions } from '@assist/application/services/assist-sessions.service';
import { RETIRED_ASSIST_PURPOSES } from '@assist/assist.startup';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { firstOf } from '@shared-kernel/domain/item-at';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import { aRunOf } from './support/run-ended';
import * as schema from './support/schema';

const WORKSPACE = 'ws_retired_assist';

let app: INestApplication;
let db: DrizzleDatabase;

const sessionOf = async (
  purpose: string,
  state: 'queued' | 'claimed',
): Promise<{ session: string; run: string }> => {
  const session = randomUUID();
  const run = await aRunOf(db, {
    id: randomUUID(),
    workspaceId: WORKSPACE,
    state,
  });

  if (state === 'claimed') {
    await db
      .update(schema.run)
      .set({
        claimedBy: 'runner_1',
        leaseExpiresAt: new Date(Date.now() + 60_000),
      })
      .where(eq(schema.run.id, run));
  }

  await db.insert(schema.assistSession).values({
    id: session,
    workspaceId: WORKSPACE,
    purpose,
    key: session,
    basedOnRunId: randomUUID(),
    runId: run,
    resultSchema: {},
    status: state === 'queued' ? 'ordered' : 'running',
    model: state === 'queued' ? null : 'claude-code/claude-sonnet-4-5',
    orderedAt: new Date(),
  });

  return { session, run };
};

const sessionState = async (id: string) =>
  firstOf(
    await db
      .select({
        status: schema.assistSession.status,
        failure: schema.assistSession.failure,
      })
      .from(schema.assistSession)
      .where(eq(schema.assistSession.id, id)),
  );

const runState = async (id: string) =>
  firstOf(
    await db
      .select({
        state: schema.run.state,
        failure: schema.run.failure,
        stopRequestedAt: schema.run.stopRequestedAt,
      })
      .from(schema.run)
      .where(eq(schema.run.id, id)),
  );

const recorded = async (kind: string, run: string) =>
  (
    await db
      .select({ id: schema.eventOutbox.id })
      .from(schema.eventOutbox)
      .where(
        and(
          eq(schema.eventOutbox.kind, kind),
          sql`${schema.eventOutbox.payload}::text like ${`%${run}%`}`,
        ),
      )
  ).length;

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
});

afterAll(async () => {
  await app.close();
});

describe('retiring the assist sessions of purposes no context orders any more', () => {
  it('fails those sessions and ends their runs through the runs context, so the run events are recorded', async () => {
    const queued = await sessionOf('insights.judge', 'queued');
    const claimed = await sessionOf('insights.pair-judge', 'claimed');
    const claims = await sessionOf('insights.claims', 'queued');
    const kept = await sessionOf('replays.change-judge', 'queued');

    await app.get(AssistSessions).retire(RETIRED_ASSIST_PURPOSES);

    for (const ended of [queued, claimed, claims]) {
      expect(await sessionState(ended.session)).toEqual({
        status: 'failed',
        failure: 'no-result',
      });
    }
    expect(await sessionState(kept.session)).toEqual({
      status: 'ordered',
      failure: null,
    });
    expect(await runState(queued.run)).toMatchObject({
      state: 'cancelled',
      failure: 'cancelled',
    });
    expect(await recorded('run.cancelled', queued.run)).toBe(1);
    expect((await runState(claimed.run))?.stopRequestedAt).toBeInstanceOf(Date);
    expect(await runState(kept.run)).toMatchObject({ state: 'queued' });
    expect(await recorded('run.cancelled', kept.run)).toBe(0);
  });

  it('changes nothing when it runs again', async () => {
    const queued = await sessionOf('insights.judge', 'queued');
    const sweeps = app.get(AssistSessions);

    await sweeps.retire(RETIRED_ASSIST_PURPOSES);
    await sweeps.retire(RETIRED_ASSIST_PURPOSES);

    expect(await recorded('run.cancelled', queued.run)).toBe(1);
  });
});
