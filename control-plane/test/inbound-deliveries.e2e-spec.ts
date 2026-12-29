import { createHmac, randomUUID } from 'node:crypto';

import { ProcessDueDeliveries } from '@integrations/application/services/process-due-deliveries.service';
import { InboundDelivery } from '@integrations/domain/aggregates/inbound-delivery.aggregate';
import { InboundDeliveryVersionConflictError } from '@integrations/domain/exceptions/inbound-delivery-version-conflict.error';
import {
  INBOUND_DELIVERIES,
  type InboundDeliveryRepository,
} from '@integrations/domain/repositories/inbound-delivery.repository';
import { DeliveryFailure } from '@integrations/domain/value-objects/delivery-failure.vo';
import { HookFiringId } from '@integrations/domain/value-objects/hook-firing-id.vo';
import { InboundDeliveryId } from '@integrations/domain/value-objects/inbound-delivery-id.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import { DeliveryWorker } from '@integrations/presentation/workers/delivery-worker';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openApp, served } from './support/app';
import * as schema from './support/schema';

const WEBHOOK_SECRET = 'e2e-webhook-secret';

describe('inbound deliveries, stored in the database (e2e)', () => {
  let app: INestApplication;
  let deliveries: InboundDeliveryRepository;
  let db: DrizzleDatabase;

  const NOW = new Date('2126-09-26T10:00:00.000Z');

  const at = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);

  const received = (id: string): InboundDelivery =>
    InboundDelivery.receive(
      {
        integration: IntegrationKey.of('github'),
        to: null,
        id: InboundDeliveryId.of(id),
        headers: { 'x-github-delivery': id },
        body: { action: 'closed' },
        causeFiringId: HookFiringId.of('firing_1'),
      },
      NOW,
    );

  const claimNext = async (now: Date): Promise<InboundDelivery | null> => {
    const next = firstOf(await deliveries.claimCandidates(now, 20, []));
    const found = next ? await deliveries.current(next) : null;

    if (!next || !found) {
      return null;
    }

    await deliveries.save(found.claimed(now));

    return deliveries.current(next);
  };

  const claimed = async (now: Date = NOW): Promise<InboundDelivery> => {
    const next = await claimNext(now);

    if (!next) {
      throw new Error('nothing was due');
    }

    return next;
  };

  const rowOf = async (id: string) => {
    const [row] = await db
      .select()
      .from(schema.inboundDelivery)
      .where(eq(schema.inboundDelivery.id, id));

    return row;
  };

  const progressOf = async (id: string) => {
    const [row] = await db
      .select({ state: schema.inboundDelivery.state })
      .from(schema.inboundDelivery)
      .where(eq(schema.inboundDelivery.id, id));

    return row.state;
  };

  beforeAll(async () => {
    // The app's own worker would read a delivery before the test has made it one that cannot be read.
    app = await openApp(
      (module) => module.overrideProvider(DeliveryWorker).useValue({}),
      { env: { GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET } },
    );
    deliveries = app.get<InboundDeliveryRepository>(INBOUND_DELIVERIES);
    db = app.get<DrizzleDatabase>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
  });

  it('takes in each delivery once', async () => {
    const id = randomUUID();

    await expect(deliveries.add(received(id))).resolves.toBe(true);
    await expect(deliveries.add(received(id))).resolves.toBe(false);

    const first = await claimed();

    expect(first.id.value).toBe(id);
    expect(first.causeFiringId?.value).toBe('firing_1');
    expect(first.headers).toEqual({ 'x-github-delivery': id });

    await deliveries.save(first.worked(NOW));
  });

  it('lets only the worker with the lease on a delivery finish it', async () => {
    const id = randomUUID();

    await deliveries.add(received(id));
    const first = await claimed();
    const later = at(11 * 60);
    const second = await claimed(later);

    expect(second.id).toEqual(first.id);

    await expect(deliveries.save(first.worked(later))).rejects.toBeInstanceOf(
      InboundDeliveryVersionConflictError,
    );
    await expect(
      deliveries.save(
        first.failedWith(DeliveryFailure.transient('nope'), later),
      ),
    ).rejects.toBeInstanceOf(InboundDeliveryVersionConflictError);
    await expect(rowOf(id)).resolves.toMatchObject({
      state: 'working',
      attempts: 0,
    });

    await deliveries.save(second.worked(later));

    await expect(rowOf(id)).resolves.toMatchObject({
      state: 'done',
      attempts: 1,
      handledAt: later,
    });
  });

  it('puts a failed delivery back to wait, and claims it once it is due', async () => {
    const id = randomUUID();

    await deliveries.add(received(id));
    await deliveries.save(
      (await claimed()).failedWith(DeliveryFailure.transient('nope'), NOW),
    );

    await expect(rowOf(id)).resolves.toMatchObject({
      state: 'pending',
      attempts: 1,
      failed: 'nope',
      dueAt: at(2),
    });
    await expect(claimNext(at(1))).resolves.toBeNull();
    const again = await claimed(at(2));
    expect(again.id.value).toBe(id);
    expect(again.attempts).toBe(1);
  });

  it('removes a finished delivery at its version, once it is past its retention', async () => {
    const id = randomUUID();

    await deliveries.add(received(id));
    await deliveries.save((await claimed()).worked(NOW));

    const later = new Date(NOW.getTime() + 31 * 24 * 60 * 60 * 1000);
    const finished = firstOf(
      (
        await deliveries.finishedBefore(
          InboundDelivery.retentionCutoff(later),
          500,
        )
      ).filter((each) => each.key.id.value === id),
    );

    if (!finished) throw new Error('the delivery did not finish');

    expect(InboundDelivery.isPastRetention(finished, later)).toBe(true);

    await deliveries.remove(finished);

    await expect(rowOf(id)).resolves.toBeUndefined();
    await expect(deliveries.remove(finished)).rejects.toThrow(
      InboundDeliveryVersionConflictError,
    );
  });

  it('stores a delivery, and why it failed, with the characters Postgres refuses replaced', async () => {
    const id = randomUUID();
    const nul = String.fromCharCode(0);
    const half = '🚀'.slice(0, 1);

    await deliveries.add(
      InboundDelivery.receive(
        {
          integration: IntegrationKey.of('github'),
          to: null,
          id: InboundDeliveryId.of(id),
          headers: { 'x-github-delivery': id },
          body: { [`k${nul}`]: `a${nul}b`, half, written: 'a\\u0000b 🚀' },
          causeFiringId: null,
        },
        NOW,
      ),
    );
    const row = await rowOf(id);
    expect(row.body).toEqual({
      'k\uFFFD': 'a\uFFFDb',
      half: '\uFFFD',
      written: 'a\\u0000b 🚀',
    });

    const next = present(
      (await deliveries.claimCandidates(at(3), 20, [])).find(
        (each) => each.id.value === id,
      ),
    );
    const delivery = present(await deliveries.current(next));
    await deliveries.save(delivery.claimed(at(3)));
    const working = present(await deliveries.current(next));
    await deliveries.save(
      working.failedWith(
        DeliveryFailure.transient(`answered a${nul}b \\u0000`),
        at(3),
      ),
    );

    await expect(rowOf(id)).resolves.toMatchObject({
      state: 'pending',
      attempts: 1,
      failed: 'answered a\uFFFDb \\u0000',
    });
  });

  it('names what is due without its text, and hands each to one of two servers in the order it is due', async () => {
    // Before the others, so that nothing they leave is due.
    const start = new Date('2125-09-26T10:00:00.000Z');
    const team = {
      workspaceId: WorkspaceId.of('ws_claims'),
      teamId: TeamId.of('team_claims'),
      teamKey: 'CLM',
    };
    const ids = Array.from({ length: 6 }, () => randomUUID());

    for (const [nth, id] of ids.entries()) {
      await deliveries.add(
        InboundDelivery.receive(
          {
            integration: IntegrationKey.of('github'),
            to: nth % 2 === 0 ? team : null,
            id: InboundDeliveryId.of(id),
            headers: { 'x-github-delivery': id },
            body: { text: 'word '.repeat(100) },
            causeFiringId: null,
          },
          new Date(start.getTime() + nth * 1000),
        ),
      );
    }

    const now = new Date(start.getTime() + 60_000);
    const due = await deliveries.claimCandidates(now, 20, []);

    expect(due.map((each) => each.id.value)).toEqual(ids);
    // One of the team and one of nobody.
    expect(
      (await deliveries.claimCandidates(now, 3, due.slice(0, 2))).map(
        (each) => each.id.value,
      ),
    ).toEqual(ids.slice(2, 5));
    expect(JSON.stringify(due)).not.toContain('word');
    expect(JSON.stringify(due)).not.toContain('x-github-delivery');

    const read: string[] = [];
    const server = () =>
      new ProcessDueDeliveries(
        deliveries,
        {
          execute: async ({ delivered }) => {
            expect(delivered.body).toEqual({ text: 'word '.repeat(100) });
            read.push(delivered.id.value);

            return null;
          },
        },
        { now: () => now, sleep: async () => {} },
        { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
        telemetryInMemory(),
        entriesApart(() => now).apart,
      );

    const [one, other] = [server(), server()];
    await one.workOne();
    expect(read).toEqual(ids.slice(0, 1));

    const worked = await Promise.all([one.processDue(), other.processDue()]);

    expect(worked.reduce((sum, each) => sum + each, 0)).toBe(5);
    expect(read).toHaveLength(ids.length);
    expect(new Set(read)).toEqual(new Set(ids));
  });

  it('reads the deliveries behind one that cannot be read, and leaves that one waiting', async () => {
    const minuteAgo = new Date(Date.now() - 60_000);
    const [bad, good] = [randomUUID(), randomUUID()];
    const arrived = (id: string, body: unknown, when: Date) =>
      deliveries.add(
        InboundDelivery.receive(
          {
            integration: IntegrationKey.of('github'),
            to: null,
            id: InboundDeliveryId.of(id),
            headers: { 'x-github-delivery': id },
            body,
            causeFiringId: null,
          },
          when,
        ),
      );

    await arrived(bad, {}, minuteAgo);
    await db
      .update(schema.inboundDelivery)
      .set({ workspaceId: '', teamId: 'team_bad', teamKey: 'BAD' })
      .where(eq(schema.inboundDelivery.id, bad));
    await arrived(good, {}, new Date(minuteAgo.getTime() + 1));

    try {
      await app.get(ProcessDueDeliveries).processDue();

      expect(await progressOf(good)).not.toBe('pending');
      expect(await progressOf(bad)).toBe('pending');
    } finally {
      await db
        .delete(schema.inboundDelivery)
        .where(eq(schema.inboundDelivery.id, bad));
    }
  }, 60_000);

  describe('a large signed body', () => {
    const send = (id: string, body: string) =>
      served(app)
        .post('/api/webhooks/github')
        .set('content-type', 'application/json')
        .set('x-github-event', 'ping')
        .set('x-github-delivery', id)
        .set(
          'x-hub-signature-256',
          `sha256=${createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex')}`,
        )
        .send(body);
    const numbers = (number: string, count: number) =>
      `{"numbers":[${Array.from({ length: count }, () => number).join()}]}`;
    const receivedOf = (id: string) =>
      deliveries.receivedAmong(IntegrationKey.of('github'), [id]);

    it('is stored as it was sent, also where jsonb would make it larger than Node can read', async () => {
      const id = randomUUID();

      try {
        // 10.6 MB. Written out in 309 digits each, the numbers take 547 MB.
        await send(id, numbers('1e308', 1_760_000)).expect(204);

        const [stored] = await db
          .select({
            bytes: sql<number>`octet_length(${schema.inboundDelivery.body}::text)`,
          })
          .from(schema.inboundDelivery)
          .where(eq(schema.inboundDelivery.id, id));
        // JavaScript writes 1e308 as 1e+308.
        expect(stored.bytes).toBe(numbers('1e+308', 1_760_000).length);
        await expect(
          deliveries.current({
            integration: IntegrationKey.of('github'),
            teamId: null,
            id: InboundDeliveryId.of(id),
          }),
        ).resolves.not.toBeNull();
      } finally {
        await db
          .delete(schema.inboundDelivery)
          .where(eq(schema.inboundDelivery.id, id));
      }
    }, 60_000);

    it('is refused where it takes more than 128 MB once JavaScript wrote out its numbers', async () => {
      const id = randomUUID();

      // 31 MB, and 136 MB written out.
      const refused = await send(id, numbers('1e20', 6_200_000));

      expect(refused.status).toBe(413);
      expect(refused.text).toContain('128 MB');
      await expect(receivedOf(id)).resolves.toEqual(new Set());
    }, 60_000);

    it('is refused where it nests too deep for JSON.stringify', async () => {
      const id = randomUUID();

      const refused = await send(
        id,
        `{"list":${'['.repeat(6_000)}${']'.repeat(6_000)}}`,
      );

      expect(refused.status).toBe(422);
      expect(refused.text).toContain('more than 1000 levels');
      await expect(receivedOf(id)).resolves.toEqual(new Set());
    });
  });

  it('names what it cleans up and what it queues again without its text', async () => {
    const team = {
      workspaceId: WorkspaceId.of('ws_cleaned'),
      teamId: TeamId.of('team_cleaned'),
      teamKey: 'CLN',
    };
    // Before the others, so that it is the only one that is due.
    const start = new Date('2124-09-26T10:00:00.000Z');
    const id = randomUUID();
    const key = {
      integration: IntegrationKey.of('github'),
      teamId: team.teamId,
      id: InboundDeliveryId.of(id),
    };

    await deliveries.add(
      InboundDelivery.receive(
        {
          integration: key.integration,
          to: team,
          id: key.id,
          headers: {},
          body: { text: 'word' },
          causeFiringId: null,
        },
        start,
      ),
    );
    const failed = (await claimed(start)).failedWith(
      DeliveryFailure.permanent('nope'),
      start,
    );
    await deliveries.save(failed);

    const version = failed.version + 1;
    const hour = 60 * 60 * 1000;
    const finished = await deliveries.finishedBefore(
      new Date(start.getTime() + hour),
      500,
    );

    expect(finished.filter((each) => each.key.id.value === id)).toEqual([
      { key, version, finishedAt: start },
    ]);
    await expect(deliveries.addressedTo(team.teamId, 500)).resolves.toEqual([
      { key, version },
    ]);
    await expect(deliveries.failedSince(start, 500)).resolves.toEqual([key]);

    await deliveries.remove({ key, version });

    await expect(deliveries.addressedTo(team.teamId, 500)).resolves.toEqual([]);
  });
});
