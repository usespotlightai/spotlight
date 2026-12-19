import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { firstOf } from '@shared-kernel/domain/item-at';
import { eq, inArray, ne, sql } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { insertRuns, noteEndedRunsOf } from './support/ended-runs';
import { eventually } from './support/eventually';
import { deleteRunnersOf, deleteRunsOf } from './support/runners';
import { requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { seatTeam } from './support/team';

const HOST = 'host-store-e2e-1';

const IMAGE = 'ghcr.io/acme/runner:main';

const STORE = 's3://acme-e2e/working-copies';

const WORKING_COPIES = { store: STORE, base: 'base-v1' };

const REPORT = {
  bootId: 'boot_1',
  name: 'build-box',
  release: '0.1.0',
  containerRuntime: 'docker',
  capacity: 4,
  running: [],
  images: [
    {
      image: IMAGE,
      isDefault: true,
      harnesses: [{ id: 'dev', models: [] }],
    },
  ],
};

class RolledBack extends Error {
  constructor(
    readonly rows: readonly {
      id: string;
      store: string | null;
      base: string | null;
    }[],
  ) {
    super('rolled back');
  }
}

const tokenOf = (character: string) =>
  `${character.repeat(8)}${randomUUID().replaceAll('-', '')}`;

describe('working copies kept by the hosts of a pool in a store of their hook (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let workspaceId: string;
  let owner: string;
  let unseat: () => Promise<void>;
  let token: string;
  let poolId: string;

  const http = () => served(app);

  const resources = () => `/api/v1/resources/workspaces/${workspaceId}`;

  const createPool = (body: object) =>
    http()
      .post(`${resources()}/runner-pools`)
      .set(TEST_USER_HEADER, owner)
      .set('Idempotency-Key', randomUUID())
      .send(body);

  const rebase = async (workingCopies: object) => {
    const pool = bodyOf<{ version: number }>(
      await http()
        .get(`/api/v1/resources/runner-pools/${poolId}`)
        .set(TEST_USER_HEADER, owner)
        .expect(200),
    );

    await http()
      .put(`/api/v1/resources/runner-pools/${poolId}`)
      .set(TEST_USER_HEADER, owner)
      .set('If-Match', `"${pool.version}"`)
      .send({ key: 'hosts', labels: ['linux'], workingCopies })
      .expect(200);
  };

  const asHost = (method: 'get' | 'delete', path: string, with_ = token) =>
    http()[method](path).set('Authorization', `Bearer ${with_}`);

  const runner = (runToken: string) => ({
    get: (path: string) =>
      http().get(path).set('Authorization', `Bearer ${runToken}`),
    post: (path: string, body?: object) =>
      http()
        .post(path)
        .set('Authorization', `Bearer ${runToken}`)
        .send(body ?? {}),
  });

  const queue = async (taskId: string, resume: object = {}) => {
    const id = randomUUID();

    await insertRuns(db, {
      ...requestedByTask(taskId),
      id,
      workspaceId,
      harness: 'dev',
      state: 'queued',
      placement: [['linux']],
      workingCopies: 'store',
      workingCopyStore: STORE,
      spec: {
        command: { executable: 'sh', args: [] },
        briefing: 'do the thing',
        handover: { options: [], noteLimit: 0 },
        resume,
      },
    });

    return id;
  };

  const claimed = async (runId: string): Promise<string> =>
    (await assigned(runId)).token;

  const assigned = async (
    runId: string,
  ): Promise<{ token: string; sandboxId: string; workingCopies: unknown }> => {
    await db
      .update(schema.sandbox)
      .set({ state: 'gone', goneAt: new Date() })
      .where(ne(schema.sandbox.state, 'gone'));
    await http()
      .put(`/api/hosts/${HOST}`)
      .set('Authorization', `Bearer ${token}`)
      .send(REPORT)
      .expect(200);

    const assignment = bodyOf<{
      token: string;
      sandboxId: string;
      workingCopies: unknown;
      work: { run: { id: string } };
    }>(
      await http()
        .post('/api/hosts/claim')
        .set('Authorization', `Bearer ${token}`)
        .send({ host: HOST, image: IMAGE })
        .expect(200),
    );

    expect(assignment.work.run.id).toBe(runId);

    return assignment;
  };

  const finished = async (runId: string) => {
    await db
      .update(schema.run)
      .set({
        state: 'completed',
        claimedBy: null,
        leaseExpiresAt: null,
        endedAt: new Date(),
      })
      .where(eq(schema.run.id, runId));
    await noteEndedRunsOf(db, [runId]);
  };

  beforeAll(async () => {
    app = await openApp();
    db = app.get<DrizzleDatabase>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    workspaceId = `store-${randomUUID().slice(0, 8)}`;
    const seat = await seatTeam(db, workspaceId);
    owner = seat.owner;
    unseat = seat.unseat;
    token = tokenOf('p');

    poolId = bodyOf<{ id: string }>(
      await createPool({
        key: 'hosts',
        labels: ['linux'],
        token,
        workingCopies: WORKING_COPIES,
      }).expect(201),
    ).id;
  });

  afterEach(async () => {
    await db
      .delete(schema.idempotentCreate)
      .where(inArray(schema.idempotentCreate.scope, [`person:${owner}`]));
    await db
      .delete(schema.configurationChange)
      .where(eq(schema.configurationChange.workspaceId, workspaceId));
    await db
      .delete(schema.workingCopyArchive)
      .where(eq(schema.workingCopyArchive.workspaceId, workspaceId));
    await db
      .delete(schema.snapshotRemoval)
      .where(eq(schema.snapshotRemoval.workspaceId, workspaceId));
    await deleteRunsOf(db, workspaceId);
    await deleteRunnersOf(db, workspaceId);
    await unseat();
  });

  it('keeps where the hosts of a pull pool keep working copies, and tells its hosts', async () => {
    const pools = await http()
      .get(`/api/v1/resources/runner-pools/${poolId}`)
      .set(TEST_USER_HEADER, owner)
      .expect(200);
    const required = await asHost('get', '/api/hosts/requirements').expect(200);

    expect(pools.body).toMatchObject({ workingCopies: WORKING_COPIES });
    expect(required.body).toMatchObject({ workingCopies: WORKING_COPIES });
  });

  it('starts a new pool with Spotlight’s archives, and refuses a store for a pool that provisions', async () => {
    const other = tokenOf('q');
    await createPool({ key: 'archives', labels: ['linux'], token: other })
      .expect(201)
      .expect(({ body }) =>
        expect(body).toMatchObject({ workingCopies: null }),
      );
    const required = await asHost(
      'get',
      '/api/hosts/requirements',
      other,
    ).expect(200);

    const refused = await createPool({
      key: 'provisioned',
      labels: [],
      provision: {
        url: 'https://provision.example.com/runs',
        secret: `whsec_${Buffer.alloc(24, 1).toString('base64')}`,
      },
      workingCopies: WORKING_COPIES,
    });

    expect(required.body).toMatchObject({ workingCopies: null });
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.body)).toContain('workingCopies');
  });

  it('refuses a store name with spaces in it', async () => {
    const refused = await createPool({
      key: 'wrong',
      labels: [],
      token: tokenOf('r'),
      workingCopies: { store: 'team a' },
    });

    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.body)).toContain('workingCopies.store');
  });

  it('archives a run’s working copy as a snapshot the host makes, and gives the next run of the task the snapshot to open from', async () => {
    const taskId = randomUUID();
    const first = await queue(taskId);
    const firstToken = await claimed(first);

    const granted = bodyOf<{
      id: string;
      url: string | null;
      snapshot: { name: string };
    }>(
      await runner(firstToken)
        .post(`/api/runs/${first}/working-copy-archive`, {
          snapshot: { base: 'base-v1' },
        })
        .expect(201),
    );
    await runner(firstToken)
      .post(`/api/runs/${first}/working-copy-archive/${granted.id}/complete`)
      .expect(204);
    await finished(first);

    const second = await queue(taskId);
    const secondToken = await claimed(second);
    const restored = await runner(secondToken)
      .get(`/api/runs/${second}/working-copy-archive`)
      .expect(200);

    expect(granted).toMatchObject({
      url: null,
      snapshot: { name: `spotlight-${granted.id}` },
    });
    expect(restored.body).toEqual({
      id: granted.id,
      url: null,
      size: null,
      sha256: null,
      snapshot: {
        store: STORE,
        name: `spotlight-${granted.id}`,
        base: 'base-v1',
        rebase: false,
      },
    });
    const row = firstOf(
      await db
        .select()
        .from(schema.workingCopyArchive)
        .where(eq(schema.workingCopyArchive.id, granted.id)),
    );
    expect(row).toMatchObject({
      snapshotStore: STORE,
      size: null,
      sha256: null,
      workingCopyKey: `work/task-${taskId}`,
    });
    expect(row?.completedAt).not.toBeNull();
  });

  it('starts a run that starts no session from the current base of its store, when its working copy descends from another', async () => {
    const taskId = randomUUID();
    const first = await queue(taskId);
    const firstToken = await claimed(first);
    const granted = bodyOf<{ id: string }>(
      await runner(firstToken)
        .post(`/api/runs/${first}/working-copy-archive`, {
          snapshot: { base: 'base-v1' },
        })
        .expect(201),
    );
    await runner(firstToken)
      .post(`/api/runs/${first}/working-copy-archive/${granted.id}/complete`)
      .expect(204);
    await finished(first);
    await db
      .update(schema.runnerPool)
      .set({ workingCopyBase: 'base-v2' })
      .where(eq(schema.runnerPool.id, poolId));

    const fresh = await queue(taskId);
    const freshToken = await claimed(fresh);
    const onNewBase = await runner(freshToken)
      .get(`/api/runs/${fresh}/working-copy-archive`)
      .expect(200);
    const rebased = bodyOf<{ id: string }>(
      await runner(freshToken)
        .post(`/api/runs/${fresh}/working-copy-archive`, {
          snapshot: { base: 'base-v2' },
        })
        .expect(201),
    );
    await runner(freshToken)
      .post(`/api/runs/${fresh}/working-copy-archive/${rebased.id}/complete`)
      .expect(204);
    await finished(fresh);

    const carrying = await queue(taskId, { sessionId: 'session_1' });
    const carryingToken = await claimed(carrying);
    const carried = await runner(carryingToken)
      .get(`/api/runs/${carrying}/working-copy-archive`)
      .expect(200);

    expect(onNewBase.body).toMatchObject({
      id: granted.id,
      snapshot: { base: 'base-v1', rebase: true },
    });
    expect(carried.body).toMatchObject({
      id: rebased.id,
      snapshot: { base: 'base-v2', rebase: false },
    });
  });

  const archiveOf = (run: string, runToken: string, base: string | null) =>
    runner(runToken).post(`/api/runs/${run}/working-copy-archive`, {
      snapshot: { base },
    });

  const archivedBy = async (run: string) =>
    db
      .select({
        store: schema.workingCopyArchive.snapshotStore,
        base: schema.workingCopyArchive.snapshotBase,
      })
      .from(schema.workingCopyArchive)
      .where(eq(schema.workingCopyArchive.grantedToRunId, run));

  it('opens a run’s working copy from the base its pool got after the host last heard, and keeps its archive', async () => {
    await rebase({ store: STORE });
    await asHost('get', '/api/hosts/requirements').expect(200);
    await rebase(WORKING_COPIES);
    const run = await queue(randomUUID());

    const assignment = await assigned(run);
    const archived = await archiveOf(run, assignment.token, 'base-v1');

    expect(assignment.workingCopies).toEqual(WORKING_COPIES);
    expect(archived.status).toBe(201);
    expect(await archivedBy(run)).toEqual([{ store: STORE, base: 'base-v1' }]);
  });

  it('keeps the archive of a run whose pool moved its base twice while it ran', async () => {
    const run = await queue(randomUUID());
    const runToken = await claimed(run);
    await rebase({ store: STORE, base: 'base-v2' });
    await rebase({ store: STORE, base: 'base-v3' });

    const archived = await archiveOf(run, runToken, 'base-v1');

    expect(archived.status).toBe(201);
    expect(await archivedBy(run)).toEqual([{ store: STORE, base: 'base-v1' }]);
  });

  it('keeps the archive of a run delivered into a live sandbox, from the base the sandbox opened with', async () => {
    const taskId = randomUUID();
    const first = await queue(taskId);
    const opened = await assigned(first);
    const sandboxId = opened.sandboxId;
    await http()
      .put(`/api/hosts/${HOST}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ ...REPORT, sandboxes: [{ id: sandboxId }] })
      .expect(200);
    await http()
      .post(`/api/runs/${first}/completion`)
      .set('Authorization', `Bearer ${opened.token}`)
      .send({ exitCode: 0, outcome: 'ended' })
      .expect(204);
    await eventually(async () => {
      const row = firstOf(
        await db
          .select({ idleSince: schema.sandbox.idleSince })
          .from(schema.sandbox)
          .where(eq(schema.sandbox.id, sandboxId)),
      );
      return row?.idleSince ? true : null;
    });
    await rebase({ store: STORE, base: 'base-v2' });
    const next = await queue(taskId);

    const reused = bodyOf<{
      token: string;
      reused: boolean;
      workingCopies: unknown;
      work: { run: { id: string } };
    }>(
      await http()
        .post('/api/hosts/claim')
        .set('Authorization', `Bearer ${token}`)
        .send({ host: HOST, image: IMAGE, sandbox: sandboxId })
        .expect(200),
    );
    const archived = await archiveOf(next, reused.token, 'base-v1');

    expect(reused).toMatchObject({
      reused: true,
      workingCopies: null,
      work: { run: { id: next } },
    });
    expect(archived.status).toBe(201);
    expect(await archivedBy(next)).toEqual([{ store: STORE, base: 'base-v1' }]);
  });

  it('refuses an archive with no base from a run whose working copy opened from a base, and says why', async () => {
    const run = await queue(randomUUID());
    const runToken = await claimed(run);

    const refused = await archiveOf(run, runToken, null);

    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({
      message:
        'Working copy archive has no base, but its working copy opened from base base-v1.',
    });
    expect(await archivedBy(run)).toEqual([]);
  });

  it('refuses an archive with no base after its pool moved to another store with a base', async () => {
    const elsewhere = 's3://acme-e2e/elsewhere';
    await rebase({ store: STORE });
    await rebase({ store: elsewhere, base: 'base-v1' });
    const run = await queue(randomUUID());
    await db
      .update(schema.run)
      .set({ workingCopyStore: elsewhere })
      .where(eq(schema.run.id, run));

    const assignment = await assigned(run);
    const refused = await archiveOf(run, assignment.token, null);

    expect(assignment.workingCopies).toEqual({
      store: elsewhere,
      base: 'base-v1',
    });
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({
      message:
        'Working copy archive has no base, but its working copy opened from base base-v1.',
    });
    expect(await archivedBy(run)).toEqual([]);
  });

  it('backfills only live sandboxes a host started, so gone and unstarted ones keep no store', async () => {
    const placed = {
      workspaceId,
      hostId: HOST,
      poolId,
      leases: [],
      startedAt: new Date(),
      idleSince: new Date(),
    };
    const ids = {
      live: randomUUID(),
      gone: randomUUID(),
      unplaced: randomUUID(),
    };
    await db.insert(schema.sandbox).values([
      { ...placed, id: ids.live, tokenHash: randomUUID(), state: 'open' },
      {
        ...placed,
        id: ids.gone,
        tokenHash: randomUUID(),
        state: 'gone',
        goneAt: new Date(),
      },
      {
        id: ids.unplaced,
        workspaceId,
        key: `work/task-${randomUUID()}`,
        state: 'open',
        leases: [],
        startedAt: new Date(),
        idleSince: new Date(),
      },
    ]);
    const backfill = readFileSync(
      join(
        __dirname,
        '../drizzle/20261219173636_r11_sandbox_working_copies.sql',
      ),
      'utf8',
    )
      .split('--> statement-breakpoint')
      .filter((each) => each.includes('UPDATE'));

    const rows = await db
      .transaction(async (tx) => {
        for (const statement of backfill) {
          await tx.execute(sql.raw(statement));
        }
        const seen = await tx
          .select({
            id: schema.sandbox.id,
            store: schema.sandbox.workingCopyStore,
            base: schema.sandbox.workingCopyBase,
          })
          .from(schema.sandbox)
          .where(inArray(schema.sandbox.id, Object.values(ids)));
        throw new RolledBack(seen);
      })
      .catch((error: unknown) => {
        if (error instanceof RolledBack) {
          return error.rows;
        }
        throw error;
      });

    expect(backfill).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        { id: ids.live, store: STORE, base: 'base-v1' },
        { id: ids.gone, store: null, base: null },
        { id: ids.unplaced, store: null, base: null },
      ]),
    );
  });

  it('refuses a request that names both a tar and a snapshot, or neither', async () => {
    const run = await queue(randomUUID());
    const runToken = await claimed(run);

    for (const body of [{ snapshot: {}, size: 1_024 }, {}]) {
      await runner(runToken)
        .post(`/api/runs/${run}/working-copy-archive`, body)
        .expect(400);
    }
  });

  it('refuses a tar from a runner whose pool keeps a store, and a base that is not the store’s', async () => {
    const run = await queue(randomUUID());
    const runToken = await claimed(run);

    const tar = await runner(runToken).post(
      `/api/runs/${run}/working-copy-archive`,
      { size: 1_024, sha256: 'c'.repeat(64) },
    );
    const elsewhere = await runner(runToken).post(
      `/api/runs/${run}/working-copy-archive`,
      { snapshot: { base: 'base-of-another-team' } },
    );

    expect(tar.status).toBe(422);
    expect(elsewhere.status).toBe(422);
    expect(
      await db
        .select()
        .from(schema.workingCopyArchive)
        .where(eq(schema.workingCopyArchive.workspaceId, workspaceId)),
    ).toEqual([]);
  });

  it('lists the snapshots of removed archives only to hosts of the same workspace and store, until a host forgets each one', async () => {
    const other = tokenOf('s');
    await createPool({
      key: 'elsewhere',
      labels: [],
      token: other,
      workingCopies: { store: 's3://acme-e2e/other' },
    }).expect(201);
    await db.insert(schema.snapshotRemoval).values([
      {
        archiveId: 'archive_2',
        workspaceId,
        store: STORE,
        queuedAt: new Date('2026-11-20T10:00:00.000Z'),
      },
      {
        archiveId: 'archive_1',
        workspaceId,
        store: STORE,
        queuedAt: new Date('2026-11-20T09:00:00.000Z'),
      },
      {
        archiveId: 'archive_3',
        workspaceId,
        store: 's3://acme-e2e/other',
        queuedAt: new Date('2026-11-20T09:00:00.000Z'),
      },
    ]);

    const listed = await asHost('get', '/api/hosts/snapshot-removals').expect(
      200,
    );
    await asHost('delete', '/api/hosts/snapshot-removals/archive_3').expect(
      404,
    );
    await asHost('delete', '/api/hosts/snapshot-removals/archive_1').expect(
      204,
    );
    const after = await asHost('get', '/api/hosts/snapshot-removals').expect(
      200,
    );
    const elsewhere = await asHost(
      'get',
      '/api/hosts/snapshot-removals',
      other,
    ).expect(200);

    expect(listed.body).toEqual({
      store: STORE,
      removals: [
        { archiveId: 'archive_1', snapshot: 'spotlight-archive_1' },
        { archiveId: 'archive_2', snapshot: 'spotlight-archive_2' },
      ],
    });
    expect(after.body).toMatchObject({
      removals: [{ archiveId: 'archive_2' }],
    });
    expect(elsewhere.body).toEqual({
      store: 's3://acme-e2e/other',
      removals: [{ archiveId: 'archive_3', snapshot: 'spotlight-archive_3' }],
    });
  });

  it('refuses the snapshot removals to a caller that is no host', async () => {
    await asHost('get', '/api/hosts/snapshot-removals', 'not-a-token').expect(
      401,
    );
  });
});
