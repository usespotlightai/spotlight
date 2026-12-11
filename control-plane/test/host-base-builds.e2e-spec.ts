import { randomUUID } from 'node:crypto';

import {
  type GitCall,
  REPOSITORY_GIT,
} from '@github/application/ports/repository-git.port';
import { WORKSPACE_CONNECTIONS } from '@github/application/ports/workspace-connections.port';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { Sandboxes } from '@runners/application/services/sandboxes.service';
import { WarmSandboxKeeping } from '@runs/application/services/warm-sandbox-keeping.service';
import { firstOf } from '@shared-kernel/domain/item-at';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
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
import { deleteRunnersOf } from './support/runners';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { seatTeam } from './support/team';

const IMAGE = 'ghcr.io/acme/runner:main';

const HOST = 'host-base-builds-e2e-1';

const OTHER_HOST = 'host-base-builds-e2e-2';

const STORE = 's3://acme-e2e/bases';

const LINE = 'team/delivery';

const MINUTE = 60_000;

const tokenOf = (character: string) =>
  `${character.repeat(8)}${randomUUID().replaceAll('-', '')}`;

interface Build {
  readonly id: string;
  readonly name: string;
  readonly from: string | null;
  readonly state: string;
  readonly error: string | null;
  readonly timings: Record<string, number | null>;
}

describe('bases that the hosts of a pool build in their store (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let workspaceId: string;
  let owner: string;
  let unseat: () => Promise<void>;
  let token: string;
  let lineId: string;
  const gitCalls: { workspaceId: string; repository: string; call: GitCall }[] =
    [];

  const http = () => served(app);

  const createPool = (body: object) =>
    http()
      .post(`/api/v1/resources/workspaces/${workspaceId}/runner-pools`)
      .set(TEST_USER_HEADER, owner)
      .set('Idempotency-Key', randomUUID())
      .send(body)
      .expect(201);

  const order = (body: object, with_ = token) =>
    http()
      .post('/api/hosts/bases')
      .set('Authorization', `Bearer ${with_}`)
      .send(body);

  const read = (id: string, with_ = token) =>
    http()
      .get(`/api/hosts/bases/${id}`)
      .set('Authorization', `Bearer ${with_}`);

  const report = (
    id: string,
    body: object,
    with_ = token,
    host: string = HOST,
  ) =>
    http()
      .put(`/api/hosts/bases/${id}`)
      .set('Authorization', `Bearer ${with_}`)
      .send({ host, ...body });

  const heartbeat = (host: string, with_: string, sandboxes: string[] = []) =>
    http()
      .put(`/api/hosts/${host}`)
      .set('Authorization', `Bearer ${with_}`)
      .send({
        bootId: 'boot_1',
        name: 'build-box',
        release: '0.1.0',
        containerRuntime: 'docker',
        capacity: 2,
        sandboxes: sandboxes.map((id) => ({ id })),
        images: [
          {
            image: IMAGE,
            isDefault: true,
            harnesses: [{ id: 'dev', models: [] }],
          },
        ],
      })
      .expect(200);

  const claim = (host: string, with_: string) =>
    http()
      .post('/api/hosts/claim')
      .set('Authorization', `Bearer ${with_}`)
      .send({ host, image: IMAGE });

  const ordered = async (body: object = {}): Promise<Build> =>
    bodyOf<Build>(
      await order({ line: LINE, name: 'base-v1', ...body }).expect(202),
    );

  const sandboxRow = async (id: string) =>
    firstOf(
      await db.select().from(schema.sandbox).where(eq(schema.sandbox.id, id)),
    ) ?? null;

  const backdate = async (id: string, ms: number) => {
    const at = new Date(Date.now() - ms);
    const base = (await sandboxRow(id))?.base ?? null;

    await db
      .update(schema.sandbox)
      .set({
        startedAt: at,
        idleSince: at,
        base: base && {
          ...base,
          orderedAt: at.toISOString(),
          claimedAt: base.claimedAt === null ? null : at.toISOString(),
        },
      })
      .where(eq(schema.sandbox.id, id));
  };

  const endedBefore = async (id: string, ms: number) => {
    const base = (await sandboxRow(id))?.base ?? null;

    await db
      .update(schema.sandbox)
      .set({
        base: base && {
          ...base,
          endedAt: new Date(Date.now() - ms).toISOString(),
        },
      })
      .where(eq(schema.sandbox.id, id));
  };

  beforeAll(async () => {
    app = await openApp((module) =>
      module
        .overrideProvider(WORKSPACE_CONNECTIONS)
        .useValue({ isConnected: async () => true })
        .overrideProvider(REPOSITORY_GIT)
        .useValue({
          call: async (
            workspace: { value: string },
            repository: { value: string },
            call: GitCall,
          ) => {
            gitCalls.push({
              workspaceId: workspace.value,
              repository: repository.value,
              call,
            });

            return {
              status: 200,
              headers: {
                'content-type': 'application/x-git-upload-pack-advertisement',
              },
              body: null,
            };
          },
        }),
    );
    db = app.get<DrizzleDatabase>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    workspaceId = `bases-${randomUUID().slice(0, 8)}`;
    const seat = await seatTeam(db, workspaceId);
    owner = seat.owner;
    unseat = seat.unseat;
    token = tokenOf('b');
    await createPool({
      key: 'hosts',
      labels: ['linux'],
      token,
      workingCopies: { store: STORE, base: null },
    });

    lineId = randomUUID();
    await db.insert(schema.line).values({
      id: lineId,
      workspaceId,
      teamId: workspaceId,
      key: 'delivery',
      name: 'Delivery',
      workingCopyStore: STORE,
    });
    await insertStations(db, [
      {
        id: randomUUID(),
        workspaceId,
        lineId,
        key: 'backlog',
        name: 'Backlog',
        position: 0,
        kind: 'backlog',
      },
      {
        id: randomUUID(),
        workspaceId,
        lineId,
        key: 'completed',
        name: 'Completed',
        position: 1,
        kind: 'completed',
      },
    ]);
    await db.insert(schema.lineRepository).values({
      lineId,
      repository: 'acme/widgets',
      setup: 'npm ci',
    });
  });

  afterEach(async () => {
    await db
      .delete(schema.idempotentCreate)
      .where(inArray(schema.idempotentCreate.scope, [`person:${owner}`]));
    await db
      .delete(schema.configurationChange)
      .where(eq(schema.configurationChange.workspaceId, workspaceId));
    await deleteRunnersOf(db, workspaceId);
    await unseat();
  });

  it('accepts an order and reads it back as building', async () => {
    const build = await ordered({ from: 'base-v0' });

    expect(build).toEqual({
      id: expect.any(String) as unknown,
      name: 'base-v1',
      from: 'base-v0',
      state: 'building',
      error: null,
      timings: { openMs: null, warmMs: null, snapshotMs: null, closeMs: null },
    });
    expect(bodyOf<Build>(await read(build.id).expect(200))).toEqual(build);
    expect(await sandboxRow(build.id)).toMatchObject({
      key: null,
      hostId: null,
      state: 'open',
      warm: { lineId, checkouts: [{ path: 'widgets', setup: 'npm ci' }] },
      base: { name: 'base-v1', from: 'base-v0', store: STORE },
    });
  });

  describe('refuses', () => {
    it('a pool that keeps no store', async () => {
      const other = tokenOf('n');
      await createPool({ key: 'archives', labels: [], token: other });

      const refused = await order({ line: LINE, name: 'base-v1' }, other);

      expect(refused.status).toBe(422);
      expect(JSON.stringify(refused.body)).toContain('keeps no working copies');
    });

    it('a line that keeps its working copies in another store', async () => {
      await db
        .update(schema.line)
        .set({ workingCopyStore: 's3://elsewhere' })
        .where(eq(schema.line.id, lineId));

      const refused = await order({ line: LINE, name: 'base-v1' });

      expect(refused.status).toBe(422);
      expect(JSON.stringify(refused.body)).toContain('s3://elsewhere');
    });

    it('a line with no repositories', async () => {
      await db
        .delete(schema.lineRepository)
        .where(eq(schema.lineRepository.lineId, lineId));

      const refused = await order({ line: LINE, name: 'base-v1' });

      expect(refused.status).toBe(422);
      expect(JSON.stringify(refused.body)).toContain('no repositories');
    });

    it('a line the workspace does not have', async () => {
      const refused = await order({ line: 'team/review', name: 'base-v1' });

      expect(refused.status).toBe(422);
      expect(JSON.stringify(refused.body)).toContain('team/review');
    });

    it('a name or a from that is not a snapshot name, and a name of an archive', async () => {
      await order({ line: LINE, name: 'base v1' }).expect(422);
      await order({ line: LINE, name: 'base-v1', from: '../x' }).expect(422);
      await order({ line: LINE, name: 'spotlight-x' }).expect(422);
      await order({ line: LINE, name: 'base-v1', from: 'base-v1' }).expect(422);
    });

    it('a second build of a name that is running, but not one that ended', async () => {
      const first = await ordered();

      const refused = await order({ line: LINE, name: 'base-v1' });

      expect(refused.status).toBe(422);
      expect(JSON.stringify(refused.body)).toContain('already running');

      await heartbeat(HOST, token);
      await claim(HOST, token).expect(200);
      await report(first.id, { outcome: 'failed', error: 'no space' }).expect(
        204,
      );
      await order({ line: LINE, name: 'base-v1' }).expect(202);
    });

    it('an unknown credential', async () => {
      await order({ line: LINE, name: 'base-v1' }, tokenOf('z')).expect(401);
    });
  });

  it('is claimed only by a host of the pool that ordered it, as a warm sandbox with its base', async () => {
    const otherToken = tokenOf('o');
    await createPool({
      key: 'others',
      labels: ['linux'],
      token: otherToken,
      workingCopies: { store: STORE, base: null },
    });
    const build = await ordered({ from: 'base-v0' });
    await heartbeat(OTHER_HOST, otherToken);
    await heartbeat(HOST, token);

    await claim(OTHER_HOST, otherToken).expect(204);
    const claimed = await claim(HOST, token).expect(200);

    expect(claimed.body).toMatchObject({
      sandboxId: build.id,
      work: {
        kind: 'sandbox',
        warm: {
          line: lineId,
          checkouts: [{ path: 'widgets', setup: 'npm ci' }],
          base: { name: 'base-v1', from: 'base-v0' },
        },
      },
    });
    await read(build.id, otherToken).expect(404);
    await report(build.id, { outcome: 'built' }, otherToken, OTHER_HOST).expect(
      404,
    );
    await report(build.id, { outcome: 'built' }, token, OTHER_HOST).expect(404);
  });

  it('records a built report with its timings, drains the sandbox, and refuses a second report', async () => {
    const build = await ordered();
    await heartbeat(HOST, token);
    await claim(HOST, token).expect(200);
    await heartbeat(HOST, token, [build.id]);

    await report(build.id, {
      outcome: 'built',
      timings: {
        openMs: 1200,
        warmMs: 723_000,
        snapshotMs: 241_000,
        closeMs: 2000,
      },
    }).expect(204);

    expect(bodyOf<Build>(await read(build.id).expect(200))).toMatchObject({
      state: 'built',
      error: null,
      timings: {
        openMs: 1200,
        warmMs: 723_000,
        snapshotMs: 241_000,
        closeMs: 2000,
      },
    });
    expect(await sandboxRow(build.id)).toMatchObject({ state: 'draining' });
    await report(build.id, { outcome: 'failed', error: 'late' }).expect(409);
  });

  it('refuses a name that the store already holds as a built base', async () => {
    const build = await ordered();
    await heartbeat(HOST, token);
    await claim(HOST, token).expect(200);
    await report(build.id, { outcome: 'built' }).expect(204);

    const refused = await order({ line: LINE, name: 'base-v1' }).expect(422);

    expect(JSON.stringify(refused.body)).toContain(
      `A base named base-v1 was built in store ${STORE} in the last 24 hours. Choose another name.`,
    );
    await order({ line: LINE, name: 'base-v2' }).expect(202);

    await endedBefore(build.id, 24 * 60 * MINUTE);
    expect(await sandboxRow(build.id)).not.toBeNull();
    await order({ line: LINE, name: 'base-v1' }).expect(202);
  });

  it('answers 404 for an id that names no build', async () => {
    await read('not-a-build').expect(404);
    await read('%20').expect(404);
    await report('not-a-build', { outcome: 'built' }).expect(404);
    await report('%20', { outcome: 'built' }).expect(404);
  });

  it('records a failed report with the host’s error', async () => {
    const build = await ordered();
    await heartbeat(HOST, token);
    await claim(HOST, token).expect(200);

    await report(build.id, {
      outcome: 'failed',
      error: 'The setup of widgets exited with code 1.',
      timings: { openMs: 900, warmMs: 30_000 },
    }).expect(204);

    expect(bodyOf<Build>(await read(build.id).expect(200))).toMatchObject({
      state: 'failed',
      error: 'The setup of widgets exited with code 1.',
      timings: { openMs: 900, warmMs: 30_000, snapshotMs: null, closeMs: null },
    });
  });

  it('fails a build whose sandbox the host lost, so the name can be built again', async () => {
    const build = await ordered();
    await heartbeat(HOST, token);
    await claim(HOST, token).expect(200);
    await backdate(build.id, 2 * MINUTE);

    await heartbeat(HOST, token, []);
    await app.get(Sandboxes).drainIdle(new Date());

    expect(await sandboxRow(build.id)).toMatchObject({ state: 'gone' });
    expect(bodyOf<Build>(await read(build.id).expect(200))).toMatchObject({
      state: 'failed',
      error: 'The host lost the sandbox before it reported the build.',
    });
    await report(build.id, { outcome: 'built' }).expect(409);
    await order({ line: LINE, name: 'base-v1' }).expect(202);
  });

  describe('lets the host of a build fetch the line’s repositories', () => {
    const fetch = (
      id: string,
      repo = 'widgets',
      service = 'git-upload-pack',
      with_ = token,
    ) =>
      http()
        .get(`/api/hosts/bases/${id}/git/${repo}/info/refs?service=${service}`)
        .set('Authorization', `Bearer ${with_}`);

    const pack = (id: string, service: string) =>
      http()
        .post(`/api/hosts/bases/${id}/git/widgets/${service}`)
        .set('Authorization', `Bearer ${token}`)
        .set('Content-Type', 'application/x-git-upload-pack-request')
        .send(Buffer.from('0000'));

    it('only to fetch, only once it is placed, and only while it builds', async () => {
      gitCalls.length = 0;
      const build = await ordered();

      await fetch(build.id).expect(404);

      await heartbeat(HOST, token);
      await claim(HOST, token).expect(200);

      await fetch(build.id).expect(200);
      await pack(build.id, 'git-upload-pack').expect(200);
      expect(gitCalls.map((each) => each.call.path)).toEqual([
        '/info/refs',
        '/git-upload-pack',
      ]);
      expect(gitCalls[0]).toMatchObject({
        workspaceId,
        repository: 'acme/widgets',
        call: { method: 'GET', search: '?service=git-upload-pack' },
      });

      await fetch(build.id, 'widgets', 'git-receive-pack').expect(404);
      await pack(build.id, 'git-receive-pack').expect(404);
      await fetch(build.id, 'gadgets').expect(404);
      await fetch('not-a-build').expect(404);
      await fetch(build.id, 'widgets', 'git-upload-pack', tokenOf('z')).expect(
        401,
      );

      await report(build.id, { outcome: 'built' }).expect(204);
      await fetch(build.id).expect(404);
      expect(gitCalls).toHaveLength(2);
    });

    it('not to a host of another pool', async () => {
      const otherToken = tokenOf('o');
      await createPool({
        key: 'others',
        labels: ['linux'],
        token: otherToken,
        workingCopies: { store: STORE, base: null },
      });
      const build = await ordered();
      await heartbeat(HOST, token);
      await claim(HOST, token).expect(200);

      await fetch(build.id, 'widgets', 'git-upload-pack', otherToken).expect(
        404,
      );
    });
  });

  it('refuses a report before a host took the build', async () => {
    const build = await ordered();

    await report(build.id, { outcome: 'built' }).expect(404);
  });

  it('builds a name once when two orders race', async () => {
    const both = await Promise.all([
      order({ line: LINE, name: 'base-v1' }),
      order({ line: LINE, name: 'base-v1' }),
    ]);

    expect(both.map((each) => each.status).sort((a, b) => a - b)).toEqual([
      202, 422,
    ]);
    expect(
      JSON.stringify(both.find((each) => each.status === 422)?.body),
    ).toContain('already running');
  });

  it('refuses a report with no outcome, a failure with no error, or a build with one', async () => {
    const build = await ordered();
    await heartbeat(HOST, token);
    await claim(HOST, token).expect(200);

    await report(build.id, { outcome: 'done' }).expect(422);
    await report(build.id, { outcome: 'failed' }).expect(422);
    await report(build.id, { outcome: 'built', error: 'boom' }).expect(422);
    await report(build.id, {
      outcome: 'built',
      timings: { openMs: -1 },
    }).expect(422);
  });

  it('fails a build that no host takes within 15 minutes', async () => {
    const build = await ordered();
    await backdate(build.id, 16 * MINUTE);

    expect(bodyOf<Build>(await read(build.id).expect(200))).toMatchObject({
      state: 'failed',
      error:
        'No host of the pool or trust took the build within 15 minutes. It needs an online host with a free slot.',
    });

    await app.get(Sandboxes).drainIdle(new Date());

    expect(await sandboxRow(build.id)).toMatchObject({
      state: 'gone',
      base: { state: 'failed' },
    });
    await heartbeat(HOST, token);
    await claim(HOST, token).expect(204);
  });

  it('is neither counted, retired nor replaced by the warm sandboxes its line keeps', async () => {
    await db
      .update(schema.line)
      .set({ warmSandboxes: 1 })
      .where(eq(schema.line.id, lineId));
    const build = await ordered();

    await app.get(WarmSandboxKeeping).keep();
    await app.get(WarmSandboxKeeping).keep();

    const warm = await db
      .select()
      .from(schema.sandbox)
      .where(
        and(
          eq(schema.sandbox.workspaceId, workspaceId),
          isNotNull(schema.sandbox.warm),
        ),
      );

    expect(warm.map((each) => each.id)).toContain(build.id);
    expect(warm).toHaveLength(2);

    await db
      .update(schema.line)
      .set({ warmSandboxes: 0 })
      .where(eq(schema.line.id, lineId));
    await app.get(WarmSandboxKeeping).keep();

    expect(await sandboxRow(build.id)).toMatchObject({ state: 'open' });
  });
});
