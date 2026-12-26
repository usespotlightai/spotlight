import type { AcceptDeliveryCommand } from '@integrations/application/commands/accept-delivery.command';
import type { DeliveryReceipt } from '@integrations/application/dto/delivery-receipt.dto';
import type {
  MissedDeliveriesPort,
  MissedDelivery,
} from '@integrations/application/ports/missed-deliveries.port';
import { unverified } from '@integrations/application/ports/webhook-provider.fake-spec';
import { RecoverMissedDeliveries } from '@integrations/application/services/recover-missed-deliveries.service';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { describe, expect, it, vi } from 'vitest';

const REVIEW: MissedDelivery = { id: 'review-178', attempt: '7' };

const setup = (
  receipt: () => Promise<DeliveryReceipt> = async () => ({
    kind: 'accepted',
  }),
) => {
  let missed: MissedDelivery[] = [REVIEW];
  let answered: MissedDelivery[] = [];
  const held = new Set<string>();
  const deliveries = {
    integration: 'github',
    missed: () => missed,
    answered: () => answered,
    confirmed: vi.fn((each: MissedDelivery) => {
      answered = answered.filter((other) => other.id !== each.id);
    }),
    read: vi.fn(async (each: MissedDelivery) =>
      unverified({
        headers: { 'x-github-delivery': each.id },
        body: { action: 'submitted' },
        raw: new Uint8Array([1]),
      }),
    ),
    recovered: vi.fn((each: MissedDelivery) => {
      missed = missed.filter((other) => other.id !== each.id);
      answered = answered.filter((other) => other.id !== each.id);
    }),
  } satisfies MissedDeliveriesPort;
  const accepting = {
    execute: vi.fn(
      async (_command: AcceptDeliveryCommand): Promise<DeliveryReceipt> =>
        receipt(),
    ),
  };
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  } satisfies LoggerPort;

  return {
    recovering: new RecoverMissedDeliveries(
      deliveries,
      {
        receivedAmong: vi.fn(
          async (_integration, ids: readonly string[]) =>
            new Set(ids.filter((id) => held.has(id))),
        ),
      },
      accepting,
      logger,
    ),
    answer: (...each: MissedDelivery[]) => {
      missed = [];
      answered = each;
    },
    hold: (id: string) => held.add(id),
    deliveries,
    accepting,
    logger,
  };
};

describe('RecoverMissedDeliveries', () => {
  it('takes a missed delivery as if it had arrived, signature and all', async () => {
    const { recovering, deliveries, accepting } = setup();

    await recovering.recover();

    expect(accepting.execute).toHaveBeenCalledTimes(1);
    expect(accepting.execute.mock.calls[0]?.[0]).toMatchObject({
      integration: 'github',
      addressedTo: null,
      delivery: {
        headers: { 'x-github-delivery': 'review-178' },
        raw: new Uint8Array([1]),
      },
      causeFiringId: null,
    });
    expect(deliveries.recovered).toHaveBeenCalledExactlyOnceWith(REVIEW);
  });

  it('leaves a delivery it could not read to the redeliveries, and tries again', async () => {
    const { recovering, deliveries, logger } = setup();
    deliveries.read.mockRejectedValueOnce(new Error('API rate limit exceeded'));

    await recovering.recover();
    await recovering.recover();

    expect(deliveries.recovered).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        deliveryId: 'review-178',
        reason: 'API rate limit exceeded',
      }),
      'Could not take a missed delivery from the provider log',
    );
  });

  it('gives up on a delivery that is refused again and again', async () => {
    const { recovering, deliveries, accepting, logger } = setup(async () => ({
      kind: 'refused',
    }));

    for (let round = 0; round < 5; round += 1) {
      await recovering.recover();
    }

    expect(accepting.execute).toHaveBeenCalledTimes(3);
    expect(deliveries.recovered).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ receipt: 'refused' }),
      'A missed delivery read from the provider log was not accepted',
    );
  });
  it('takes a delivery GitHub logged as answered that never arrived here, and confirms one that did', async () => {
    const { recovering, deliveries, accepting, logger, answer, hold } = setup();
    const merged = { id: 'closed-370', attempt: '9' };
    const opened = { id: 'opened-373', attempt: '8' };
    answer(opened, merged);
    hold('opened-373');

    await recovering.recover();
    await recovering.recover();

    expect(deliveries.confirmed).toHaveBeenCalledExactlyOnceWith(opened);
    expect(accepting.execute).toHaveBeenCalledOnce();
    expect(deliveries.read).toHaveBeenCalledExactlyOnceWith(merged);
    expect(deliveries.recovered).toHaveBeenCalledExactlyOnceWith(merged);
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it('tries a delivery that another server answered and that then failed once in each run', async () => {
    const { recovering, deliveries, answer } = setup();
    answer(REVIEW);
    deliveries.missed = () => [REVIEW];
    deliveries.read.mockRejectedValue(new Error('API rate limit exceeded'));

    await recovering.recover();

    expect(deliveries.read).toHaveBeenCalledOnce();
  });

  it('counts a delivery the receiver answers itself, such as a ping, as taken', async () => {
    const { recovering, deliveries } = setup(async () => ({
      kind: 'answered',
      body: 'pong',
    }));

    await recovering.recover();

    expect(deliveries.recovered).toHaveBeenCalledExactlyOnceWith(REVIEW);
  });
  it('says once that an answered delivery never arrived, and gives up on it after three refusals', async () => {
    const { recovering, accepting, logger, answer } = setup(async () => ({
      kind: 'refused',
    }));
    answer({ id: 'closed-372', attempt: '10' });

    for (let round = 0; round < 5; round += 1) {
      await recovering.recover();
    }

    expect(accepting.execute).toHaveBeenCalledTimes(3);
    expect(
      logger.warn.mock.calls.filter(
        ([, message]) =>
          message ===
          'The provider logged deliveries as answered that never arrived here',
      ),
    ).toHaveLength(1);
  });

  it('takes the next missed delivery after a failure that has no text', async () => {
    const { recovering, deliveries, answer } = setup();
    const next: MissedDelivery = { id: 'review-179', attempt: '8' };
    answer(REVIEW, next);
    deliveries.read.mockRejectedValueOnce(Object.create(null));

    await recovering.recover();

    expect(deliveries.recovered).toHaveBeenCalledExactlyOnceWith(next);
  });
});
