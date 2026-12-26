import { createHmac, randomUUID } from 'node:crypto';

import {
  APP_HOOK_DELIVERIES,
  type AppHookDeliveriesPort,
  type HookDeliveryAttempt,
} from '@github/application/ports/app-hook-deliveries.port';
import { HookRedeliveries } from '@github/application/services/hook-redeliveries.service';
import { RecoverMissedDeliveries } from '@integrations/application/services/recover-missed-deliveries.service';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { SystemClock } from '@platform/time/system-clock';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openApp, served } from './support/app';
import * as schema from './support/schema';

const SECRET = 'e2e-webhook-secret';

const GUID = randomUUID();

const ATTEMPT = '3857433992984805400';

const REVIEW = {
  action: 'submitted',
  review: { id: 1, state: 'changes_requested', body: 'Keep `?assignee=`.' },
  pull_request: { number: 178 },
  repository: { full_name: 'acme/missed' },
};

const RAW = JSON.stringify(REVIEW);

const HEADERS = {
  'x-github-delivery': GUID,
  'x-github-event': 'pull_request_review',
  'x-hub-signature-256': `sha256=${createHmac('sha256', SECRET).update(RAW).digest('hex')}`,
};

const failedAttempt: HookDeliveryAttempt = {
  id: ATTEMPT,
  guid: GUID,
  deliveredAt: new Date(Date.now() - 2 * 60_000),
  statusCode: 500,
};

describe('a GitHub delivery that never arrived (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  const github = {
    page: vi.fn(async () => ({ attempts: [failedAttempt], next: null })),
    redeliver: vi.fn(async () => {}),
    requestOf: vi.fn(async () => ({
      headers: HEADERS,
      body: REVIEW,
      raw: Buffer.from(RAW),
    })),
  } satisfies AppHookDeliveriesPort;

  const rowsOf = () =>
    db
      .select()
      .from(schema.inboundDelivery)
      .where(eq(schema.inboundDelivery.id, GUID));

  beforeAll(async () => {
    app = await openApp(
      (module) => module.overrideProvider(APP_HOOK_DELIVERIES).useValue(github),
      { env: { GITHUB_WEBHOOK_SECRET: SECRET } },
    );
    db = app.get<DrizzleDatabase>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
  });

  it('is taken from the delivery log of GitHub, once, as if it had arrived', async () => {
    await app.get(HookRedeliveries).redeliver();
    await app.get(RecoverMissedDeliveries).recover();
    await app.get(RecoverMissedDeliveries).recover();

    const [row, ...more] = await rowsOf();
    expect(more).toEqual([]);
    expect(row).toMatchObject({
      integration: 'github',
      headers: HEADERS,
      body: REVIEW,
    });
    expect(github.requestOf).toHaveBeenCalledExactlyOnceWith(ATTEMPT);
    expect(app.get(HookRedeliveries).missed()).toEqual([]);
  });

  it('is not taken twice when GitHub delivers it after all', async () => {
    await served(app)
      .post('/api/webhooks/github')
      .set(HEADERS)
      .set('content-type', 'application/json')
      .send(RAW)
      .expect(204);

    expect(await rowsOf()).toHaveLength(1);
  });
});

describe('a GitHub delivery that another server answered (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  const merge = {
    action: 'closed',
    pull_request: { number: 370, merged: true },
    repository: { full_name: 'acme/answered-elsewhere' },
  };
  const opened = { ...merge, action: 'opened' };
  const requestOf = (body: object) => {
    const raw = JSON.stringify(body);
    const guid = randomUUID();

    return {
      guid,
      raw,
      headers: {
        'x-github-delivery': guid,
        'x-github-event': 'pull_request',
        'x-hub-signature-256': `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}`,
      },
    };
  };
  const lost = requestOf(merge);
  const arrived = requestOf(opened);
  const answeredAt = new Date(Date.now() - 2 * 60_000);
  const github = {
    page: vi.fn(async () => ({
      attempts: [
        {
          id: '3857724981834153984',
          guid: lost.guid,
          deliveredAt: answeredAt,
          statusCode: 204,
        },
        {
          id: '3857724892573097984',
          guid: arrived.guid,
          deliveredAt: answeredAt,
          statusCode: 204,
        },
      ],
      next: null,
    })),
    redeliver: vi.fn(async () => {}),
    requestOf: vi.fn(async () => ({
      headers: lost.headers,
      body: merge,
      raw: Buffer.from(lost.raw),
    })),
  } satisfies AppHookDeliveriesPort;

  const rowsOf = (guid: string) =>
    db
      .select()
      .from(schema.inboundDelivery)
      .where(eq(schema.inboundDelivery.id, guid));

  // Spotlight's clock moved a month ahead, as QA moves it; GitHub stamps its log in real time.
  const ahead: ClockPort = {
    now: () => new Date(Date.now() + 29 * 24 * 60 * 60_000),
    sleep: (ms, cancelled) => new SystemClock().sleep(ms, cancelled),
  };

  beforeAll(async () => {
    app = await openApp(
      (module) =>
        module
          .overrideProvider(APP_HOOK_DELIVERIES)
          .useValue(github)
          .overrideProvider(CLOCK)
          .useValue(ahead),
      { env: { GITHUB_WEBHOOK_SECRET: SECRET } },
    );
    db = app.get<DrizzleDatabase>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
  });

  it('is taken from the delivery log once, while one that arrived here is left alone, even with Spotlight’s clock moved ahead', async () => {
    await served(app)
      .post('/api/webhooks/github')
      .set(arrived.headers)
      .set('content-type', 'application/json')
      .send(arrived.raw)
      .expect(204);

    await app.get(HookRedeliveries).redeliver();
    await app.get(RecoverMissedDeliveries).recover();
    await app.get(RecoverMissedDeliveries).recover();

    expect(await rowsOf(lost.guid)).toEqual([
      expect.objectContaining({ headers: lost.headers, body: merge }),
    ]);
    expect(await rowsOf(arrived.guid)).toHaveLength(1);
    expect(github.requestOf).toHaveBeenCalledExactlyOnceWith(
      '3857724981834153984',
    );
    expect(app.get(HookRedeliveries).answered()).toEqual([]);
  });

  it('takes a delivery whose texts hold what Postgres refuses', async () => {
    const review = requestOf({
      ...merge,
      comment: { body: `a${String.fromCharCode(0)}b ${'🚀'.slice(0, 1)}` },
    });

    await served(app)
      .post('/api/webhooks/github')
      .set(review.headers)
      .set('content-type', 'application/json')
      .send(review.raw)
      .expect(204);

    expect(await rowsOf(review.guid)).toEqual([
      expect.objectContaining({
        body: { ...merge, comment: { body: 'a\uFFFDb \uFFFD' } },
      }),
    ]);
  });
});
