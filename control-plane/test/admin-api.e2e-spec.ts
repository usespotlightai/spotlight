import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import * as schema from './support/schema';

const ADMIN_TOKEN = `admin.${randomUUID()}`;

interface AdminWorkspace {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly createdAt: string;
  readonly memberCount: number;
}

interface AdminPage {
  readonly items: readonly AdminWorkspace[];
  readonly next: string | null;
}

const at = (day: number) => new Date(Date.UTC(2026, 8, day, 9, 0, 0));

describe('admin API (e2e)', () => {
  let app: INestApplication;
  let unset: INestApplication;
  let db: DrizzleDatabase;

  const owner = randomUUID();
  const member = randomUUID();
  const outsider = randomUUID();

  const workspaces = [
    { id: randomUUID(), slug: 'admin-acme', createdAt: at(1) },
    { id: randomUUID(), slug: 'admin-globex', createdAt: at(2) },
    { id: randomUUID(), slug: 'admin-initech', createdAt: at(3) },
  ];
  const [acme, globex, initech] = workspaces;

  const admin = (token = ADMIN_TOKEN) => ({
    get: (path: string) =>
      served(app).get(path).set('Authorization', `Bearer ${token}`),
    post: (path: string) =>
      served(app).post(path).set('Authorization', `Bearer ${token}`),
  });

  beforeAll(async () => {
    app = await openApp(undefined, {
      env: { SPOTLIGHT_ADMIN_TOKEN: ADMIN_TOKEN },
    });
    unset = await openApp(undefined, { sharingDatabaseOf: app });
    db = app.get<DrizzleDatabase>(DRIZZLE);

    await db.insert(schema.user).values([
      { id: owner, name: 'Ada', email: `${owner}@example.com` },
      { id: member, name: 'Bea', email: `${member}@example.com` },
      { id: outsider, name: 'Cy', email: `${outsider}@example.com` },
    ]);
    await db.insert(schema.workspace).values(
      workspaces.map((each) => ({
        id: each.id,
        slug: each.slug,
        name: each.slug,
        createdAt: each.createdAt,
      })),
    );
    await db.insert(schema.workspaceMember).values([
      { workspaceId: acme.id, userId: owner, role: 'owner', createdAt: at(4) },
      {
        workspaceId: acme.id,
        userId: member,
        role: 'member',
        createdAt: at(5),
      },
      { workspaceId: globex.id, userId: owner, role: 'owner' },
      { workspaceId: initech.id, userId: outsider, role: 'owner' },
    ]);
  });

  afterAll(async () => {
    await unset.close();
    await app.close();
  });

  it('answers 404 on every admin route when no admin token is set', async () => {
    const http = () => served(unset);
    const calls = [
      () => http().get('/api/admin/workspaces'),
      () => http().get(`/api/admin/workspaces/${acme.id}`),
      () => http().get(`/api/admin/workspaces/${acme.id}/members`),
      () => http().get('/api/admin/ended-platform-runners'),
      () =>
        http()
          .post('/api/admin/event-webhook/redeliver')
          .send({ since: '2026-11-01T00:00:00Z' }),
      () =>
        http()
          .post('/api/admin/event-deliveries/redeliver')
          .send({ since: '2026-11-01T00:00:00Z' }),
      () =>
        http()
          .post('/api/admin/inbound-deliveries/redeliver')
          .send({ since: '2026-11-01T00:00:00Z' }),
    ];

    for (const call of calls) {
      await call().set('Authorization', `Bearer ${ADMIN_TOKEN}`).expect(404);
    }
  });

  it('refuses a call without the admin token, with a session, or with a workspace token', async () => {
    const issued = await served(app)
      .post(`/api/v1/resources/workspaces/${acme.id}/tokens`)
      .set(TEST_USER_HEADER, owner)
      .set('Idempotency-Key', randomUUID())
      .send({ name: 'ci', scopes: ['read', 'plan', 'configure'] });

    expect(issued.status).toBe(201);

    const workspaceToken = issued.headers['spotlight-workspace-token'];

    await served(app).get('/api/admin/workspaces').expect(401);
    await served(app)
      .get('/api/admin/workspaces')
      .set(TEST_USER_HEADER, owner)
      .expect(401);
    await admin(workspaceToken).get('/api/admin/workspaces').expect(401);
    await admin('wrong-admin-token-0123456789abcdefghij')
      .get('/api/admin/workspaces')
      .expect(401);
  });

  it('lists the ended runners of the platform pools in the order they ended, page by page, and only those', async () => {
    const minute = (at: number) => new Date(Date.UTC(2026, 11, 22, 9, at));
    const ended = (
      minutes: number | null,
      given: { platform?: boolean; workspaceId?: string } = {},
    ) => ({
      id: randomUUID(),
      workspaceId: given.workspaceId ?? acme.id,
      poolId: randomUUID(),
      platform: given.platform ?? true,
      tokenHash: randomUUID(),
      claimBy: minute(5),
      startedAt: minute(0),
      endedAt: minutes === null ? null : minute(minutes),
    });
    const second = ended(20, { workspaceId: globex.id });
    const first = ended(10);
    const together = [ended(30), ended(30)].sort((one, other) =>
      one.id < other.id ? -1 : 1,
    );

    await db
      .insert(schema.runner)
      .values([
        second,
        first,
        ...together,
        ended(null),
        ended(15, { platform: false }),
        ended(40),
      ]);

    const seen: { runnerId: string; workspaceId: string; endedAt: string }[] =
      [];
    let next: string | null = null;

    do {
      const page: {
        items: typeof seen;
        next: string | null;
      } = bodyOf(
        await admin()
          .get('/api/admin/ended-platform-runners')
          .query({
            since: minute(10).toISOString(),
            until: minute(40).toISOString(),
            limit: 1,
            ...(next === null ? {} : { after: next }),
          })
          .expect(200),
      );

      seen.push(...page.items);
      next = page.next;
    } while (next !== null);

    expect(seen.map((each) => each.runnerId)).toEqual(
      [first, second, ...together].map((each) => each.id),
    );
    expect(seen[1]).toEqual({
      runnerId: second.id,
      workspaceId: globex.id,
      startedAt: minute(0).toISOString(),
      claimedAt: null,
      endedAt: minute(20).toISOString(),
    });

    await admin().get('/api/admin/ended-platform-runners').expect(400);
    await admin()
      .get('/api/admin/ended-platform-runners')
      .query({ since: minute(0).toISOString(), until: 'tomorrow' })
      .expect(400);
    await admin()
      .get('/api/admin/ended-platform-runners')
      .query({
        since: minute(40).toISOString(),
        until: minute(10).toISOString(),
      })
      .expect(400);
    await admin()
      .get('/api/admin/ended-platform-runners')
      .query({
        since: minute(10).toISOString(),
        until: minute(10).toISOString(),
      })
      .expect(400);
    await admin()
      .get('/api/admin/ended-platform-runners')
      .query({
        since: minute(10).toISOString(),
        until: minute(40).toISOString(),
        after: 'not-a-cursor',
      })
      .expect(422);
  });

  it('never takes the admin token on a route that is not an admin route', async () => {
    await admin().get('/api/workspaces').expect(401);
    await admin().get(`/api/v1/resources/workspaces/${acme.id}`).expect(401);
  });

  it('lists every workspace oldest first, a page at a time', async () => {
    const first = await admin().get('/api/admin/workspaces?limit=2');

    expect(first.status).toBe(200);

    const page = bodyOf<AdminPage>(first);

    expect(page.items.map((each) => each.slug)).toEqual([
      'admin-acme',
      'admin-globex',
    ]);
    expect(page.items[0]).toEqual({
      id: acme.id,
      slug: 'admin-acme',
      name: 'admin-acme',
      createdAt: at(1).toISOString(),
      memberCount: 2,
    });
    expect(page.next).not.toBeNull();

    const second = bodyOf<AdminPage>(
      await admin()
        .get(`/api/admin/workspaces?limit=2&after=${page.next}`)
        .expect(200),
    );

    expect(second.items.map((each) => each.slug)).toEqual(['admin-initech']);
    expect(second.next).toBeNull();
  });

  it('lists only the workspaces created at or after a time', async () => {
    const answer = await admin()
      .get(`/api/admin/workspaces?since=${at(2).toISOString()}`)
      .expect(200);

    expect(bodyOf<AdminPage>(answer).items.map((each) => each.slug)).toEqual([
      'admin-globex',
      'admin-initech',
    ]);
  });

  it('refuses a cursor it did not give, a bad limit and a bad time', async () => {
    await admin().get('/api/admin/workspaces?after=nonsense').expect(422);
    await admin().get('/api/admin/workspaces?limit=0').expect(400);
    await admin().get('/api/admin/workspaces?since=soon').expect(400);
  });

  it('reads one workspace, and finds none for an id that names none', async () => {
    const answer = await admin()
      .get(`/api/admin/workspaces/${globex.id}`)
      .expect(200);

    expect(answer.body).toEqual({
      id: globex.id,
      slug: 'admin-globex',
      name: 'admin-globex',
      createdAt: at(2).toISOString(),
      memberCount: 1,
    });
    await admin().get(`/api/admin/workspaces/${randomUUID()}`).expect(404);
  });

  it('lists the members of a workspace with their roles', async () => {
    const answer = await admin()
      .get(`/api/admin/workspaces/${acme.id}/members`)
      .expect(200);

    expect(answer.body).toEqual([
      {
        id: owner,
        email: `${owner}@example.com`,
        name: 'Ada',
        role: 'owner',
        joinedAt: at(4).toISOString(),
      },
      {
        id: member,
        email: `${member}@example.com`,
        name: 'Bea',
        role: 'member',
        joinedAt: at(5).toISOString(),
      },
    ]);
    await admin()
      .get(`/api/admin/workspaces/${randomUUID()}/members`)
      .expect(404);
  });

  it('queues the webhook deliveries that failed since a time again, whenever they were received', async () => {
    const receivedAt = new Date(Date.now() - 3 * 60 * 60_000);
    const failedAt = new Date(Date.now() - 60 * 60_000);
    const id = randomUUID();

    await db.insert(schema.inboundDelivery).values({
      integration: 'adminnoprovider',
      id,
      headers: {},
      body: {},
      state: 'failed',
      attempts: 1,
      dueAt: receivedAt,
      failed: 'A stored task has two pull requests in one repository',
      receivedAt,
      handledAt: failedAt,
    });
    const earlier = randomUUID();

    await db.insert(schema.inboundDelivery).values({
      integration: 'adminnoprovider',
      id: earlier,
      headers: {},
      body: {},
      state: 'failed',
      attempts: 1,
      dueAt: receivedAt,
      failed: 'A stored task has two pull requests in one repository',
      receivedAt,
      handledAt: receivedAt,
    });

    await admin()
      .post('/api/admin/inbound-deliveries/redeliver')
      .send({ since: 'yesterday' })
      .expect(400);

    const answer = await admin()
      .post('/api/admin/inbound-deliveries/redeliver')
      .send({ since: new Date(failedAt.getTime() - 1_000).toISOString() });

    expect(answer.status).toBe(200);
    expect(bodyOf<{ queued: number; truncated: boolean }>(answer)).toEqual({
      queued: 1,
      truncated: false,
    });

    const rows = await db
      .select({
        state: schema.inboundDelivery.state,
        failed: schema.inboundDelivery.failed,
      })
      .from(schema.inboundDelivery)
      .where(eq(schema.inboundDelivery.id, id));

    // The delivery worker may already have read it again.
    expect(rows.map((each) => each.state === 'failed')).toEqual([false]);
    expect(rows.map((each) => each.failed)).toEqual([null]);

    const untouched = await db
      .select({ state: schema.inboundDelivery.state })
      .from(schema.inboundDelivery)
      .where(eq(schema.inboundDelivery.id, earlier));

    expect(untouched).toEqual([{ state: 'failed' }]);
  });

  it('queues dead letters of the outbox again, and refuses a subscriber no one registered', async () => {
    await admin()
      .post('/api/admin/event-deliveries/redeliver')
      .send({ since: '2026-11-01T00:00:00Z', subscriber: 'test.no-such' })
      .expect(404);

    const answer = await admin()
      .post('/api/admin/event-deliveries/redeliver')
      .send({ since: '2999-01-01T00:00:00Z' });

    expect(answer.status).toBe(200);
    expect(bodyOf<{ queued: number; truncated: boolean }>(answer)).toEqual({
      queued: 0,
      truncated: false,
    });
  });

  it('finds no workspace once it is deleted', async () => {
    await served(app)
      .delete(`/api/v1/resources/workspaces/${initech.id}`)
      .set(TEST_USER_HEADER, outsider)
      .set('If-Match', '"0"')
      .expect(204);

    await admin().get(`/api/admin/workspaces/${initech.id}`).expect(404);
  });
});
