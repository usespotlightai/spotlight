import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { EventDelivery } from '@platform/events/event-delivery';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { AdminEventDeliveriesController } from '@platform/http/controllers/admin-event-deliveries.controller';
import { subscribing } from '@shared-kernel/application/ports/domain-event-subscriber.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const SINCE = '2026-11-01T00:00:00Z';

const controller = () => {
  const redeliver = vi.fn(async () => ({ queued: 3, truncated: false }));
  const redeliverEvery = vi.fn(async () => ({ queued: 7, truncated: true }));
  const subscribers = new EventSubscribers();

  subscribers.register([
    subscribing('work.close-task-pull-request', [], async () => []),
  ]);

  const admin = new AdminEventDeliveriesController(
    subscribers,
    partial<EventDelivery>({ redeliver, redeliverEvery }),
  );

  return { admin, redeliver, redeliverEvery };
};

describe('AdminEventDeliveriesController', () => {
  it('queues the dead letters of the subscriber named again since the time', async () => {
    const { admin, redeliver, redeliverEvery } = controller();

    await expect(
      admin.redeliver({
        since: SINCE,
        subscriber: 'work.close-task-pull-request',
        limit: 5,
      }),
    ).resolves.toEqual({ queued: 3, truncated: false });
    expect(redeliver).toHaveBeenCalledExactlyOnceWith(
      'work.close-task-pull-request',
      new Date(SINCE),
      5,
    );
    expect(redeliverEvery).not.toHaveBeenCalled();
  });

  it('queues the dead letters of every subscriber again when it names none', async () => {
    const { admin, redeliver, redeliverEvery } = controller();

    await expect(admin.redeliver({ since: SINCE })).resolves.toEqual({
      queued: 7,
      truncated: true,
    });
    expect(redeliverEvery).toHaveBeenCalledExactlyOnceWith(
      new Date(SINCE),
      undefined,
    );
    expect(redeliver).not.toHaveBeenCalled();
  });

  it('answers 404 for a subscriber that no one registered', async () => {
    const { admin, redeliver } = controller();

    await expect(
      admin.redeliver({ since: SINCE, subscriber: 'work.no-such' }),
    ).rejects.toThrow(NotFoundException);
    expect(redeliver).not.toHaveBeenCalled();
  });

  it('refuses a body without since, with a blank subscriber, or with a limit out of range', async () => {
    const { admin, redeliver, redeliverEvery } = controller();

    await expect(admin.redeliver(undefined)).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      admin.redeliver({ since: SINCE, subscriber: ' ' }),
    ).rejects.toThrow(BadRequestException);
    await expect(admin.redeliver({ since: SINCE, limit: 0 })).rejects.toThrow(
      BadRequestException,
    );
    expect(redeliver).not.toHaveBeenCalled();
    expect(redeliverEvery).not.toHaveBeenCalled();
  });
});
