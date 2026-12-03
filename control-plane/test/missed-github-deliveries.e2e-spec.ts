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
