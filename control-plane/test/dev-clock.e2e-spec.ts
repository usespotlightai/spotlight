import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import {
  IDEMPOTENT_CREATES,
  type IdempotentCreatesPort,
} from '@shared-kernel/application/ports/idempotent-creates.port';
import { IdempotencyKey } from '@shared-kernel/domain/value-objects/idempotency-key.vo';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served } from './support/app';
import { bodyOf } from './support/body';

const ADMIN_TOKEN = `admin.${randomUUID()}`;
const DAY_MS = 24 * 60 * 60_000;
const SLACK_MS = 60_000;

interface Reading {
  readonly now: string;
  readonly aheadMs: number;
  readonly swept?: string[];
  readonly failed?: string[];
}

describe('dev clock', () => {
  let app: INestApplication;
  let plain: INestApplication;

  const admin = (on: INestApplication) => ({
    get: () =>
      served(on)
        .get('/api/admin/dev/clock')
        .set('Authorization', `Bearer ${ADMIN_TOKEN}`),
    post: (body: object) =>
      served(on)
        .post('/api/admin/dev/clock')
        .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
        .send(body),
    delete: () =>
      served(on)
        .delete('/api/admin/dev/clock')
        .set('Authorization', `Bearer ${ADMIN_TOKEN}`),
  });

  const aheadOf = (at: Date | string): number =>
    new Date(at).getTime() - Date.now();

  const databaseNow = async (on: INestApplication): Promise<Date> => {
    const { rows } = await on
      .get<DrizzleDatabase>(DRIZZLE)
      .execute<{ at: Date }>(sql`select app_now() as at`);

    return new Date(rows[0]?.at ?? 0);
  };

  beforeAll(async () => {
    app = await openApp(undefined, {
      env: { SPOTLIGHT_ADMIN_TOKEN: ADMIN_TOKEN, SPOTLIGHT_DEV_CLOCK: true },
    });
    plain = await openApp(undefined, {
      env: { SPOTLIGHT_ADMIN_TOKEN: ADMIN_TOKEN },
    });
  });

  afterAll(async () => {
    await plain.close();
    await app.close();
  });

  it('answers 404 on every route when the dev clock is off', async () => {
    for (const call of [
      () => admin(plain).get(),
      () => admin(plain).post({ advance: '8d' }),
      () => admin(plain).delete(),
    ]) {
      expect((await call()).status).toBe(404);
    }
  });

  it('moves the control plane, its database and their windows 8 days forward, and never back by a step, while a control plane without it keeps real time', async () => {
    const create = {
      by: `dev-clock-${randomUUID()}`,
      key: IdempotencyKey.of(randomUUID()),
      request: { name: 'first' },
    };
    const creates = app.get<IdempotentCreatesPort>(IDEMPOTENT_CREATES);
    expect(await creates.reserve(create)).toEqual({ kind: 'new' });
    await creates.recordCreated(create, 'created-1');
    expect(
      await creates.reserve({ ...create, request: { name: 'other' } }),
    ).toEqual({ kind: 'key-reused' });

    expect(Math.abs(aheadOf(await databaseNow(app)))).toBeLessThan(SLACK_MS);

    const before = await admin(app).get();
    expect(before.status).toBe(200);
    expect(bodyOf<Reading>(before).aheadMs).toBe(0);

    const moved = await admin(app).post({ advance: '8d', sweep: false });

    expect(moved.status).toBe(200);
    expect(bodyOf<Reading>(moved).aheadMs).toBe(8 * DAY_MS);
    expect(aheadOf(bodyOf<Reading>(moved).now)).toBeGreaterThan(
      8 * DAY_MS - SLACK_MS,
    );
    expect(aheadOf(app.get<ClockPort>(CLOCK).now())).toBeGreaterThan(
      8 * DAY_MS - SLACK_MS,
    );
    expect(aheadOf(await databaseNow(app))).toBeGreaterThan(
      8 * DAY_MS - SLACK_MS,
    );
    expect(Math.abs(aheadOf(plain.get<ClockPort>(CLOCK).now()))).toBeLessThan(
      SLACK_MS,
    );

    // The key was kept for 24 hours, and 8 days have passed.
    expect(
      await creates.reserve({ ...create, request: { name: 'other' } }),
    ).toEqual({ kind: 'new' });
    const { rows } = await app
      .get<DrizzleDatabase>(DRIZZLE)
      .execute<{ at: Date }>(
        sql`select created_at as at from idempotent_create where scope = ${create.by}`,
      );
    expect(aheadOf(new Date(rows[0]?.at ?? 0))).toBeGreaterThan(
      8 * DAY_MS - SLACK_MS,
    );

    for (const advance of ['-1d', '0d', 'tomorrow']) {
      expect((await admin(app).post({ advance })).status).toBe(400);
    }
  });

  it('keeps how far ahead it runs over a restart', async () => {
    const restarted = await openApp(undefined, {
      env: { SPOTLIGHT_ADMIN_TOKEN: ADMIN_TOKEN, SPOTLIGHT_DEV_CLOCK: true },
      sharingDatabaseOf: app,
    });

    try {
      expect(aheadOf(restarted.get<ClockPort>(CLOCK).now())).toBeGreaterThan(
        8 * DAY_MS - SLACK_MS,
      );
    } finally {
      await restarted.close();
    }
  });

  it('runs the timed jobs after a move unless told not to', async () => {
    const moved = await admin(app).post({ advance: '1h' });

    expect(moved.status).toBe(200);
    expect(bodyOf<Reading>(moved).swept).toEqual(
      expect.arrayContaining(['OutboxRetentionWorker.tick']),
    );
    expect(bodyOf<Reading>(moved).failed).toEqual([]);
  });

  it('goes back on real time once deleted', async () => {
    const rewound = await admin(app).delete();

    expect(rewound.status).toBe(200);
    expect(bodyOf<Reading>(rewound).aheadMs).toBe(0);
    expect(Math.abs(aheadOf(await databaseNow(app)))).toBeLessThan(SLACK_MS);
  });
});
