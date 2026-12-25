import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { eq, inArray } from 'drizzle-orm';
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
import { parsedAs } from './support/body';
import { insertRuns } from './support/ended-runs';
import { eventually } from './support/eventually';
import { addressOf } from './support/http-server';
import { deleteRunnersOf, deleteRunsOf } from './support/runners';
import { requestedBySpec } from './support/runs';
import * as schema from './support/schema';
import { seatTeam } from './support/team';

const SECRET = `whsec_${Buffer.from('s'.repeat(32)).toString('base64')}`;

interface Provisioning {
  readonly data: { readonly runId: string; readonly image: string | null };
}

const UNREADY = 'ghcr.io/acme/unready:1';
const READY = 'ghcr.io/acme/ready:1';

// A provision URL that answers 429 with the given Retry-After until `open` is set, then 202. With `unready`, the 429 is only for work with that image, and says so.
const full = async (
  retryAfter: string,
  unready: string | null = null,
): Promise<{
  server: Server;
  url: string;
  bodies: string[];
  statuses: number[];
  open: () => void;
}> => {
  const bodies: string[] = [];
  const statuses: number[] = [];
  let opened = false;
  const server = createServer((request, response) => {
    let body = '';

    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      bodies.push(body);
      const refused =
        !opened &&
        (unready === null ||
          parsedAs<Provisioning>(body).data.image === unready);
      response.statusCode = refused ? 429 : 202;
      if (refused) {
        response.setHeader('retry-after', retryAfter);
      }
      statuses.push(response.statusCode);
      response.end(
        refused && unready !== null
          ? JSON.stringify({
              type: 'work.not-ready',
              reason: 'The image is being prepared.',
            })
          : undefined,
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    server,
    url: `http://127.0.0.1:${addressOf(server).port}/runs`,
    bodies,
    statuses,
    open: () => {
      opened = true;
    },
  };
};

const waited = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

describe('a push pool that answers 429 (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let workspaceId: string;
  let owner: string;
  let unseat: () => Promise<void>;
  let endpoint: Awaited<ReturnType<typeof full>> | null = null;

  const pooled = async (retryAfter: string, unready: string | null = null) => {
    endpoint = await full(retryAfter, unready);

    await served(app)
      .post(`/api/v1/resources/workspaces/${workspaceId}/runner-pools`)
      .set(TEST_USER_HEADER, owner)
      .set('Idempotency-Key', randomUUID())
      .send({
        key: 'jobs',
        labels: ['jobs'],
        provision: { url: endpoint.url, secret: SECRET },
      })
      .expect(201);

    return endpoint;
  };

  const queueWith = async (images: readonly (string | null)[]) => {
    const from = Date.now() - 60_000;
    const rows = images.map((image, at) => {
      const id = randomUUID();

      return {
        ...requestedBySpec(id),
        id,
        workspaceId,
        harness: 'dev',
        state: 'queued' as const,
        createdAt: new Date(from + at),
        placement: [['jobs']],
        placementImage: image,
        spec: {
          command: { executable: 'sh', args: [] },
          briefing: 'do the thing',
          handover: { options: [], noteLimit: 0 },
          resume: {},
          injectedSecrets: [],
        },
      };
    });

    await insertRuns(db, rows);

    return rows.map(({ id }) => id);
  };

  const queue = async () => {
    const [id = ''] = await queueWith([null]);

    return id;
  };

  const unreadyOnes = (count: number) =>
    Array.from({ length: count }, () => UNREADY);

  const callsFor = (
    pool: Awaited<ReturnType<typeof full>>,
    image: string,
  ): readonly string[] =>
    pool.bodies
      .map((each) => parsedAs<Provisioning>(each).data)
      .filter((each) => each.image === image)
      .map((each) => each.runId);

  beforeAll(async () => {
    app = await openApp();
    db = app.get<DrizzleDatabase>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    workspaceId = `push-full-${randomUUID().slice(0, 8)}`;
    const seat = await seatTeam(db, workspaceId);
    owner = seat.owner;
    unseat = seat.unseat;
  });

  afterEach(async () => {
    endpoint?.server.close();
    endpoint = null;
    await db
      .delete(schema.idempotentCreate)
      .where(inArray(schema.idempotentCreate.scope, [`person:${owner}`]));
    await db
      .delete(schema.configurationChange)
      .where(eq(schema.configurationChange.workspaceId, workspaceId));
    await deleteRunsOf(db, workspaceId);
    await deleteRunnersOf(db, workspaceId);
    await unseat();
  });

  it('calls the pool no more while its Retry-After lasts, and the run keeps waiting', async () => {
    const pool = await pooled('120');
    const runId = await queue();

    await eventually(async () => (pool.statuses.length > 0 ? true : undefined));
    await waited(4_000);

    expect(pool.statuses).toEqual([429]);
    const [run] = await db
      .select({ state: schema.run.state })
      .from(schema.run)
      .where(eq(schema.run.id, runId));
    expect(run.state).toBe('queued');
  });

  it('calls the pool again once its Retry-After is over, and provisions the run', async () => {
    const pool = await pooled('1');
    const runId = await queue();

    await eventually(async () => (pool.statuses.length > 0 ? true : undefined));
    pool.open();

    await eventually(async () =>
      pool.bodies.find(
        (each, at) =>
          pool.statuses[at] === 202 &&
          parsedAs<Provisioning>(each).data.runId === runId,
      ),
    );
    expect(pool.statuses[0]).toBe(429);
  });

  it('holds only the work with an image that the pool is not ready for, counts no failed attempt, and starts the work behind it', async () => {
    const pool = await pooled('120', UNREADY);
    const runIds = await queueWith([...unreadyOnes(25), READY]);

    await eventually(async () => callsFor(pool, READY).length > 0);
    const asked = callsFor(pool, UNREADY).length;
    await waited(3_000);

    expect(callsFor(pool, READY)).toEqual([runIds[25]]);
    expect(asked).toBeLessThanOrEqual(20);
    expect(callsFor(pool, UNREADY)).toHaveLength(asked);

    const held = await db
      .select({
        state: schema.run.state,
        attempts: schema.run.provisionAttempts,
      })
      .from(schema.run)
      .where(inArray(schema.run.id, runIds.slice(0, 25)));

    expect(held).toHaveLength(25);
    expect(
      held.every((each) => each.state === 'queued' && each.attempts === 0),
    ).toBe(true);
  });

  it('keeps starting other work while the pool answers not ready again each second, and starts the held work once it is ready', async () => {
    const pool = await pooled('1', UNREADY);
    const runIds = await queueWith(unreadyOnes(25));

    await eventually(async () => callsFor(pool, UNREADY).length > 20);
    const [behind] = await queueWith([READY]);
    const asked = callsFor(pool, UNREADY).length;
    await eventually(async () => callsFor(pool, READY).includes(behind));

    // One piece of work asks for the image at a time.
    expect(callsFor(pool, UNREADY).length - asked).toBeLessThanOrEqual(5);

    pool.open();

    await eventually(async () => {
      const accepted = new Set(
        pool.bodies
          .filter((_, at) => pool.statuses[at] === 202)
          .map((each) => parsedAs<Provisioning>(each).data.runId),
      );

      return runIds.every((each) => accepted.has(each));
    });
  });
});
