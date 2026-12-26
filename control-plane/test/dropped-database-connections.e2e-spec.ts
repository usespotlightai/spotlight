import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { ENV } from '@platform/config/config.constants';
import type { Env } from '@platform/config/env.schema';
import { ReadinessChecks } from '@platform/health/readiness-checks';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import {
  OUTAGES,
  type OutagesPort,
} from '@shared-kernel/application/ports/outages.port';
import { S3Readiness } from '@work/infrastructure/storage/s3-readiness';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { databaseNamed, E2E_SERVER } from './support/e2e-database-url';
import { eventually } from './support/eventually';
import * as schema from './support/schema';

const reachableS3 = { name: 's3', check: async () => undefined };

const BUSY_QUERY = 'select pg_sleep(30)';

// Straight to Postgres, past any pooler, as a failover or a restart of the database would do.
const terminateConnectionsOf = async (app: INestApplication): Promise<void> => {
  const database = new URL(app.get<Env>(ENV).DATABASE_URL).pathname.slice(1);
  const admin = new Client({
    connectionString: databaseNamed(E2E_SERVER, database),
  });

  await admin.connect();
  try {
    // The busy transaction must hold its connection when it is dropped: a sleep that starts after
    // the drop runs on a fresh connection, and outlasts the test.
    await eventually(async () => {
      const sleeping = await admin.query(
        "select 1 from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and state = 'active' and position($1 in query) > 0",
        [BUSY_QUERY],
      );
      return sleeping.rowCount !== null && sleeping.rowCount > 0;
    });
    const terminated = await admin.query<{ pid: number }>(
      'select pid, pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()',
    );
    // Each process ends a moment after its signal. Until then a query can still reach it, also through an idle connection that the pooler keeps and the app does not see.
    await eventually(async () => {
      const left = await admin.query(
        'select 1 from pg_stat_activity where pid = any($1)',
        [terminated.rows.map(({ pid }) => pid)],
      );
      return left.rowCount === 0;
    });
  } finally {
    await admin.end();
  }
};

const outcomeOf = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => 'committed',
    (error: unknown) => `failed: ${String(error)}`,
  );

const failureOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => null,
    (error: unknown) => error,
  );

describe('a dropped database connection', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let context: DrizzleContext;
  let drops: Parameters<LoggerPort['warn']>[];
  const crashes: unknown[] = [];
  const crash = (error: unknown) => crashes.push(error);
  let hold!: () => void;
  const holding = new Promise<void>((resolve) => {
    hold = resolve;
  });
  let opened!: () => void;
  const open = new Promise<void>((resolve) => {
    opened = resolve;
  });
  let idleOutcome: Promise<string>;
  let busyOutcome: Promise<string>;
  let failures: Promise<unknown[]>;

  beforeAll(async () => {
    process.on('uncaughtException', crash);
    app = await openApp((module) =>
      module.overrideProvider(S3Readiness).useFactory({
        inject: [ReadinessChecks],
        factory: (checks: ReadinessChecks) => {
          checks.register(reachableS3);
          return reachableS3;
        },
      }),
    );
    db = app.get(DRIZZLE);
    context = app.get(DrizzleContext);
    const warnings = vi.spyOn(app.get<LoggerPort>(LOGGER), 'warn');
    const dropsIn = () =>
      warnings.mock.calls.filter(
        ([, message]) => message === 'Database connection dropped',
      );

    await served(app).get('/api/health/ready').expect(200);

    const idle = context.inTransaction(async () => {
      await context.db.execute(sql`select 1`);
      opened();
      await holding;
      await context.db.execute(sql`select 1`);
    });
    const busy = context.inTransaction(() =>
      context.db.execute(sql.raw(BUSY_QUERY)),
    );
    idleOutcome = outcomeOf(idle);
    busyOutcome = outcomeOf(busy);
    failures = Promise.all([idle, busy].map(failureOf));
    await open;

    await terminateConnectionsOf(app);
    try {
      await eventually(async () => crashes.length > 0 || dropsIn().length > 0);
    } finally {
      // The spy is restored before each test, so keep what it saw.
      drops = [...dropsIn()];
      hold();
    }
  });

  const workspaceCreated = async (): Promise<string> => {
    const founder = randomUUID();
    await db
      .insert(schema.user)
      .values({ id: founder, name: 'Ada', email: `${founder}@example.com` });

    const created = await served(app)
      .post('/api/workspaces')
      .set(TEST_USER_HEADER, founder)
      .send({
        name: 'Acme',
        slug: `acme-${randomUUID().slice(0, 8)}`,
        teamName: 'Core',
        survey: { jobFunction: 'engineering' },
      })
      .expect(201);

    return bodyOf<{ id: string }>(created).id;
  };

  afterAll(async () => {
    process.off('uncaughtException', crash);
    await app.close();
  });

  it('tells such a failure from one of the work itself, also once the rollback failed as well', async () => {
    const outages = app.get<OutagesPort>(OUTAGES);

    expect((await failures).map((each) => outages.isOutage(each))).toEqual([
      true,
      true,
    ]);
  });

  it('fails the transactions that held a connection, and does not end the process', async () => {
    expect(await idleOutcome).toMatch(/^failed/);
    expect(await busyOutcome).toMatch(/^failed/);
    expect(crashes).toEqual([]);
  });

  it('logs the drop at warn, with the host and the database', () => {
    expect(drops).toContainEqual([
      {
        err: expect.any(Error) as unknown,
        host: expect.any(String) as unknown,
        database: new URL(app.get<Env>(ENV).DATABASE_URL).pathname.slice(1),
      },
      'Database connection dropped',
    ]);
  });

  it('serves the next request on a new connection, and is ready again', async () => {
    expect(await workspaceCreated()).toEqual(expect.any(String));
    await served(app).get('/api/health/ready').expect(200);
  });

  it('keeps no dropped connection: as many queries at once as the pool holds all succeed', async () => {
    const { DATABASE_POOL_MAX } = app.get<Env>(ENV);

    await expect(
      Promise.all(
        Array.from({ length: DATABASE_POOL_MAX }, () =>
          db.execute(sql`select pg_sleep(0.05)`),
        ),
      ),
    ).resolves.toHaveLength(DATABASE_POOL_MAX);
  });

  it('delivers the events recorded after the drop: the outbox worker resumes', async () => {
    const id = await workspaceCreated();

    const delivered = await eventually(async () => {
      const rows = await db
        .select({ subscriber: schema.eventDelivery.subscriber })
        .from(schema.eventDelivery)
        .innerJoin(
          schema.eventOutbox,
          eq(schema.eventOutbox.id, schema.eventDelivery.eventId),
        )
        .where(
          and(
            isNotNull(schema.eventDelivery.deliveredAt),
            sql`${schema.eventOutbox.payload}::text like ${`%${id}%`}`,
          ),
        );

      return rows.length > 0 ? rows : null;
    });

    expect(delivered.length).toBeGreaterThan(0);
    expect(crashes).toEqual([]);
  });
});
