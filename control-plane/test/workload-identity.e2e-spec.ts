import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  openWorkloadIssuer,
  type WorkloadIssuer,
} from '@platform/workload/workload-issuer.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
import { eq } from 'drizzle-orm';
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
import { awaitingCheck } from './support/change-stacks';
import { eventually } from './support/eventually';
import { deleteRunnersOf } from './support/runners';
import { requestedBySpec } from './support/runs';
import * as schema from './support/schema';
import { seatTeam } from './support/team';

const SUBJECT = 'system:serviceaccount:spotlight:runner';

const HOST = 'pod-a-host-000001';

interface Claimed {
  readonly runnerId: string;
  readonly token: string;
  readonly work: { run: { id: string } };
}

describe('a host claiming through a runner trust, as a platform workload with no token (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let platform: WorkloadIssuer;
  let workspaceId: string;
  let owner: string;
  let unseat: () => Promise<void>;

  const http = () => served(app);

  const trusted = async (labels: string[] = ['vpc-internal']) => {
    const made = await http()
      .post(`/api/v1/resources/workspaces/${workspaceId}/runner-trusts`)
      .set(TEST_USER_HEADER, owner)
      .set('Idempotency-Key', randomUUID())
      .send({
        key: 'production',
        issuer: platform.issuer,
        subject: SUBJECT,
        labels,
      });

    expect(made.status).toBe(201);

    return bodyOf<{ id: string; version: number }>(made);
  };

  const workload = () => platform.issue({ sub: SUBJECT, aud: 'spotlight' });

  const claim = (trust: string, token: string) =>
    http()
      .post('/api/hosts/claim')
      .set('Authorization', `Bearer ${token}`)
      .set('Spotlight-Trust', trust)
      .send({
        host: HOST,
        image: 'ghcr.io/acme/runner:main',
      });

  const heartbeat = (trust: string, token: string, running: string[] = []) =>
    http()
      .put(`/api/hosts/${HOST}`)
      .set('Authorization', `Bearer ${token}`)
      .set('Spotlight-Trust', trust)
      .send({
        bootId: 'boot_1',
        name: 'pod-a',
        release: '0.1.0',
        containerRuntime: 'docker',
        capacity: 2,
        running,
        images: [
          {
            image: 'ghcr.io/acme/runner:main',
            isDefault: true,
            harnesses: [{ id: 'dev', models: [] }],
          },
        ],
      });

  const hostRow = async () => {
    const row = firstOf(
      await db
        .select()
        .from(schema.runnerHost)
        .where(eq(schema.runnerHost.id, HOST)),
    );

    return row ?? null;
  };

  const queue = async (placement: string[]) => {
    const id = randomUUID();

    await db.insert(schema.run).values({
      ...requestedBySpec(id),
      id,
      workspaceId,
      harness: 'dev',
      state: 'queued',
      priority: 1000,
      placement: placement.length > 0 ? [placement] : [],
      spec: {
        command: { executable: 'sh', args: [] },
        briefing: 'do the thing',
        handover: { options: [], noteLimit: 0 },
        resume: {},
      },
    });

    return id;
  };

  beforeAll(async () => {
    app = await openApp();
    db = app.get<DrizzleDatabase>(DRIZZLE);
    platform = await openWorkloadIssuer();
  });

  afterAll(async () => {
    await platform.close();
    await app.close();
  });

  beforeEach(async () => {
    workspaceId = `workload-${randomUUID().slice(0, 8)}`;
    const seat = await seatTeam(db, workspaceId);
    owner = seat.owner;
    unseat = seat.unseat;
  });

  afterEach(async () => {
    await db
      .delete(schema.idempotentCreate)
      .where(eq(schema.idempotentCreate.scope, `person:${owner}`));
    await deleteRunnersOf(db, workspaceId);
    await unseat();
  });

  it('claims work placed on its trust’s label with the token its platform issued, through a one-run runner of that trust', async () => {
    const trust = await trusted();
    const placed = await queue(['vpc-internal']);
    await heartbeat(trust.id, await workload()).expect(200);

    const claimed = await claim(trust.id, await workload());

    expect(claimed.status).toBe(200);
    expect(claimed.body).toEqual({
      runnerId: expect.any(String) as unknown,
      token: expect.any(String) as unknown,
      egressToken: expect.any(String) as unknown,
      sandboxId: expect.any(String) as unknown,
      sandboxToken: expect.any(String) as unknown,
      allowedHosts: [],
      reused: false,
      workingCopies: null,
      work: expect.objectContaining({
        kind: 'run',
        run: expect.anything() as unknown,
      }) as unknown,
    });
    const answer = bodyOf<Claimed>(claimed);
    expect(answer.work.run.id).toBe(placed);

    const [started] = await db
      .select({
        trustId: schema.runner.trustId,
        poolId: schema.runner.poolId,
        hostId: schema.runner.hostId,
        workId: schema.runner.workId,
      })
      .from(schema.runner)
      .where(eq(schema.runner.id, answer.runnerId));

    expect(started).toEqual({
      trustId: trust.id,
      poolId: null,
      hostId: HOST,
      workId: placed,
    });

    await http()
      .post(`/api/runs/${placed}/lease`)
      .set('Authorization', `Bearer ${answer.token}`)
      .expect(201);
  });

  it('leaves work placed on a label its trust does not carry', async () => {
    const trust = await trusted();
    const placed = await queue(['gpu']);
    await heartbeat(trust.id, await workload()).expect(200);

    await claim(trust.id, await workload()).expect(204);

    const still = firstOf(
      await db
        .select({ state: schema.run.state })
        .from(schema.run)
        .where(eq(schema.run.id, placed)),
    );

    expect(still?.state).toBe('queued');
  });

  it('hands over a check placed on its trust’s label', async () => {
    const trust = await trusted();
    const stackId = await awaitingCheck(db, workspaceId, [['vpc-internal']]);
    await heartbeat(trust.id, await workload()).expect(200);

    const claimed = await claim(trust.id, await workload());

    expect(claimed.status).toBe(200);
    expect(bodyOf<Claimed>(claimed).work).toMatchObject({
      kind: 'check',
      check: { stackId },
    });
  });

  it('does not accept a token for another workload, another audience, or signed by anyone else', async () => {
    const trust = await trusted();

    for (const token of [
      await platform.issue({
        sub: 'system:serviceaccount:x:y',
        aud: 'spotlight',
      }),
      await platform.issue({ sub: SUBJECT, aud: 'vault' }),
      await platform.forge({ sub: SUBJECT, aud: 'spotlight' }),
    ]) {
      expect((await claim(trust.id, token)).status).toBe(401);
      expect((await heartbeat(trust.id, token)).status).toBe(401);
    }

    expect((await claim(randomUUID(), await workload())).status).toBe(401);
    expect(
      (
        await http()
          .get('/api/hosts/requirements')
          .set('Authorization', `Bearer ${await workload()}`)
          .set('Spotlight-Trust', randomUUID())
      ).status,
    ).toBe(401);
  });

  it('does not accept anyone through a trust once it is deleted, and deletes the hosts that came in by it', async () => {
    const trust = await trusted();
    await queue(['vpc-internal']);
    await heartbeat(trust.id, await workload()).expect(200);

    await http()
      .delete(`/api/v1/resources/runner-trusts/${trust.id}`)
      .set(TEST_USER_HEADER, owner)
      .set('If-Match', `"${trust.version}"`)
      .expect(204);

    expect((await claim(trust.id, await workload())).status).toBe(401);
    expect((await heartbeat(trust.id, await workload())).status).toBe(401);
    await eventually(async () => (await hostRow()) === null);
  });

  it('does not accept anyone into a workspace that is deleted', async () => {
    const trust = await trusted();

    await unseat();

    expect((await claim(trust.id, await workload())).status).toBe(401);
  });

  it('lets a host through a trust send a heartbeat with what it has and what it runs, and request what it should serve', async () => {
    const trust = await trusted();

    const answered = await heartbeat(trust.id, await workload(), ['run-1']);

    expect(answered.status).toBe(200);
    expect(answered.body).toEqual({
      workspace: expect.any(String) as unknown,
      drain: [],
    });

    expect(await hostRow()).toMatchObject({
      workspaceId: bodyOf<{ workspace: string }>(answered).workspace,
      trustId: trust.id,
      poolId: null,
      bootId: 'boot_1',
      name: 'pod-a',
      release: '0.1.0',
      containerRuntime: 'docker',
      capacity: 2,
      running: ['run-1'],
    });

    await http()
      .get('/api/hosts/requirements')
      .set('Authorization', `Bearer ${await workload()}`)
      .set('Spotlight-Trust', trust.id)
      .expect(200);
  });
});
