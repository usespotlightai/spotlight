import { RedeliverFailedDeliveriesHandler } from '@integrations/application/commands/handlers/redeliver-failed-deliveries.handler';
import { RedeliverFailedDeliveriesCommand } from '@integrations/application/commands/redeliver-failed-deliveries.command';
import {
  type DeliveryKey,
  InboundDelivery,
} from '@integrations/domain/aggregates/inbound-delivery.aggregate';
import { InboundDeliveryVersionConflictError } from '@integrations/domain/exceptions/inbound-delivery-version-conflict.error';
import type { InboundDeliveryRepository } from '@integrations/domain/repositories/inbound-delivery.repository';
import { InboundDeliveryId } from '@integrations/domain/value-objects/inbound-delivery-id.vo';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const RECEIVED = new Date('2026-11-29T20:54:54.000Z');

const NOW = new Date('2026-11-30T09:00:00.000Z');

const gaveUp = (id: string): InboundDelivery => {
  const received = InboundDelivery.receive(
    {
      integration: IntegrationKey.of('github'),
      to: null,
      id: InboundDeliveryId.of(id),
      headers: {},
      body: {},
      causeFiringId: null,
    },
    RECEIVED,
  );

  return InboundDelivery.rehydrate({
    integration: received.integration,
    to: received.to,
    id: received.id,
    headers: received.headers,
    body: received.body,
    causeFiringId: received.causeFiringId,
    receivedAt: received.receivedAt,
    progress: {
      kind: 'failed',
      at: RECEIVED,
      failure: 'A stored task has two pull requests in one repository',
    },
    attempts: 8,
    version: 3,
  });
};

const handler = (
  failed: readonly InboundDelivery[],
  { conflicting = '', now = failed } = {},
) => {
  const saved: InboundDelivery[] = [];
  const failedSince = vi.fn(async (_since: Date, max: number) =>
    failed.slice(0, max).map((each) => each.key),
  );
  const current = vi.fn(
    async ({ id }: DeliveryKey) =>
      now.find((each) => each.id.equals(id)) ?? null,
  );
  const deliveries = partial<InboundDeliveryRepository>({
    failedSince,
    current,
    save: vi.fn(async (delivery: InboundDelivery) => {
      if (delivery.id.value === conflicting) {
        throw new InboundDeliveryVersionConflictError(delivery.id.value);
      }

      saved.push(delivery);
    }),
  });
  const redelivering = new RedeliverFailedDeliveriesHandler(
    deliveries,
    partial<ClockPort>({ now: () => NOW }),
    partial<LoggerPort>({ info: vi.fn() }),
  );

  return { redelivering, saved, failedSince, current };
};

describe('RedeliverFailedDeliveriesHandler', () => {
  it('queues the deliveries that Spotlight gave up on since the time again, with all their attempts', async () => {
    const { redelivering, saved, failedSince } = handler([
      gaveUp('d_1'),
      gaveUp('d_2'),
    ]);

    await expect(
      redelivering.execute(new RedeliverFailedDeliveriesCommand(RECEIVED, 10)),
    ).resolves.toEqual({ queued: 2, truncated: false });
    expect(failedSince).toHaveBeenCalledWith(RECEIVED, 11);
    expect(saved.map((each) => [each.id.value, each.progress])).toEqual([
      ['d_1', { kind: 'pending', dueAt: NOW, failure: null }],
      ['d_2', { kind: 'pending', dueAt: NOW, failure: null }],
    ]);
    expect(saved.every((each) => each.attempts === 0)).toBe(true);
  });

  it('stops at the limit and says more may wait', async () => {
    const { redelivering, saved } = handler([
      gaveUp('d_1'),
      gaveUp('d_2'),
      gaveUp('d_3'),
    ]);

    await expect(
      redelivering.execute(new RedeliverFailedDeliveriesCommand(RECEIVED, 2)),
    ).resolves.toEqual({ queued: 2, truncated: true });
    expect(saved.map((each) => each.id.value)).toEqual(['d_1', 'd_2']);
  });

  it('loads only those it queues, and leaves one that is gone or no longer failed', async () => {
    const [gone, again, last, more] = [
      gaveUp('d_1'),
      gaveUp('d_2'),
      gaveUp('d_3'),
      gaveUp('d_4'),
    ];
    const { redelivering, saved, current } = handler(
      [gone, again, last, more],
      { now: [again.redelivered(NOW), last, more] },
    );

    await expect(
      redelivering.execute(new RedeliverFailedDeliveriesCommand(RECEIVED, 3)),
    ).resolves.toEqual({ queued: 1, truncated: true });
    expect(saved.map((each) => each.id.value)).toEqual(['d_3']);
    expect(current.mock.calls.map(([{ id }]) => id.value)).toEqual([
      'd_1',
      'd_2',
      'd_3',
    ]);
  });

  it('leaves a delivery that changed since it was read, and does not count it', async () => {
    const { redelivering, saved } = handler([gaveUp('d_1'), gaveUp('d_2')], {
      conflicting: 'd_1',
    });

    await expect(
      redelivering.execute(new RedeliverFailedDeliveriesCommand(RECEIVED, 10)),
    ).resolves.toEqual({ queued: 1, truncated: false });
    expect(saved.map((each) => each.id.value)).toEqual(['d_2']);
  });
});
