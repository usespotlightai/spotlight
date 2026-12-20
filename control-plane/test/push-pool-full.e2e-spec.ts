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
  readonly data: { readonly runId: string };
}

// A provision URL that answers 429 with the given Retry-After until `open` is set, then 202.
const full = async (
  retryAfter: string,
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
      response.statusCode = opened ? 202 : 429;
      if (!opened) {
        response.setHeader('retry-after', retryAfter);
      }
      statuses.push(response.statusCode);
      response.end();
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

  const pooled = async (retryAfter: string) => {
    endpoint = await full(retryAfter);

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

  const queue = async () => {
    const id = randomUUID();

    await insertRuns(db, {
      ...requestedBySpec(id),
      id,
      workspaceId,
      harness: 'dev',
      state: 'queued',
      placement: [['jobs']],
      spec: {
        command: { executable: 'sh', args: [] },
        briefing: 'do the thing',
        handover: { options: [], noteLimit: 0 },
        resume: {},
        injectedSecrets: [],
      },
    });

    return id;
  };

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
});
