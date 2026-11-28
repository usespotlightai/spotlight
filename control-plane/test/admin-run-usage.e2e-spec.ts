import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { insertRuns } from './support/ended-runs';
import { measuredUsageRow } from './support/run-usages';
import { requestedBySpec } from './support/runs';
import * as schema from './support/schema';

const ADMIN_TOKEN = `admin.${randomUUID()}`;

const RUNS = 520;

interface Announcement {
  readonly announced: number;
  readonly next: string | null;
}

describe('announcing run usage again from the admin API (e2e)', () => {
  let app: INestApplication;
  let unset: INestApplication;
  let since: Date;
  let db: DrizzleDatabase;

  const announce = (body: object, token = ADMIN_TOKEN) =>
    served(app)
      .post('/api/admin/run-usage/announce')
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  beforeAll(async () => {
    app = await openApp(undefined, {
      env: { SPOTLIGHT_ADMIN_TOKEN: ADMIN_TOKEN },
    });
    unset = await openApp(undefined, { sharingDatabaseOf: app });
    const endedAt = new Date();

    db = app.get<DrizzleDatabase>(DRIZZLE);
    since = new Date(endedAt.getTime() - 1_000);

    const runIds = Array.from({ length: RUNS }, () => randomUUID());

    await insertRuns(
      db,
      runIds.map((id) => ({
        id,
        workspaceId: 'ws_admin',
        harness: 'dev',
        ...requestedBySpec(id),
        state: 'completed' as const,
        endedAt,
        exitCode: 0,
        spec: {
          command: { executable: 'sh', args: [] },
          briefing: 'do the thing',
          handover: { options: [], noteLimit: 0 },
          resume: {},
        },
      })),
    );
    await db.insert(schema.runUsage).values(
      runIds.map((runId) =>
        measuredUsageRow({
          runId,
          attempt: 1,
          steps: 3,
          recordedAt: endedAt,
        }),
      ),
    );
  }, 120_000);

  afterAll(async () => {
    await unset.close();
    await app.close();
  });

  it('answers 404 when no admin token is set', async () => {
    await served(unset)
      .post('/api/admin/run-usage/announce')
      .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
      .send({ since: since.toISOString() })
      .expect(404);
  });

  it('refuses a call without the admin token, with a session, or with another token', async () => {
    const body = { since: since.toISOString() };

    await served(app)
      .post('/api/admin/run-usage/announce')
      .send(body)
      .expect(401);
    await served(app)
      .post('/api/admin/run-usage/announce')
      .set(TEST_USER_HEADER, randomUUID())
      .send(body)
      .expect(401);
    await announce(body, 'wrong-admin-token-0123456789abcdefghij').expect(401);
  });

  it('announces every recorded run once, a page a call, until next is null', async () => {
    const pages: number[] = [];
    let after: string | null = null;

    do {
      const answer: Announcement = bodyOf<Announcement>(
        await announce({
          since: since.toISOString(),
          limit: 200,
          ...(after === null ? {} : { after }),
        }).expect(200),
      );

      pages.push(answer.announced);
      after = answer.next;
    } while (after !== null);

    expect(pages).toEqual([200, 200, 120]);

    const announced = await db
      .select({ runId: sql<string>`${schema.eventOutbox.payload} ->> 'runId'` })
      .from(schema.eventOutbox)
      .where(
        and(
          eq(schema.eventOutbox.kind, 'runs.run-usage-recorded.v2'),
          sql`${schema.eventOutbox.payload} ->> 'workspaceId' = 'ws_admin'`,
        ),
      );

    expect(new Set(announced.map((each) => each.runId)).size).toBe(RUNS);
    expect(announced).toHaveLength(RUNS);
  });

  it('caps a page at 200 runs, and gives 50 when no limit is given', async () => {
    const capped = bodyOf<Announcement>(
      await announce({ since: since.toISOString(), limit: 1_000 }).expect(200),
    );
    const plain = bodyOf<Announcement>(
      await announce({ since: since.toISOString() }).expect(200),
    );

    expect(capped.announced).toBe(200);
    expect(plain.announced).toBe(50);
  });

  it('refuses a body that does not give since as a time, or a bad limit or after', async () => {
    await announce({}).expect(400);
    await announce({ since: 'soon' }).expect(400);
    await announce({ since: since.toISOString(), limit: 0 }).expect(400);
    await announce({ since: since.toISOString(), limit: 1.5 }).expect(400);
    await announce({ since: since.toISOString(), after: 7 }).expect(400);
  });

  it('refuses a cursor from before since, and one it never gave', async () => {
    const first = bodyOf<Announcement>(
      await announce({ since: since.toISOString(), limit: 1 }).expect(200),
    );

    expect(first.next).not.toBeNull();

    await announce({
      since: new Date(since.getTime() + 60_000).toISOString(),
      after: first.next,
    }).expect(422);
    await announce({ since: since.toISOString(), after: 'nonsense' }).expect(
      422,
    );
  });
});
