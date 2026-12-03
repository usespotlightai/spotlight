import type { AcceptDeliveryCommand } from '@integrations/application/commands/accept-delivery.command';
import type { DeliveryReceipt } from '@integrations/application/dto/delivery-receipt.dto';
import type {
  MissedDeliveriesPort,
  MissedDelivery,
} from '@integrations/application/ports/missed-deliveries.port';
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
  const deliveries = {
    integration: 'github',
    missed: () => missed,
    read: vi.fn(async (each: MissedDelivery) => ({
      headers: { 'x-github-delivery': each.id },
      body: { action: 'submitted' },
      raw: new Uint8Array([1]),
    })),
    recovered: vi.fn((each: MissedDelivery) => {
      missed = missed.filter((other) => other.id !== each.id);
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
    recovering: new RecoverMissedDeliveries(deliveries, accepting, logger),
    deliveries,
    accepting,
    logger,
  };
};

describe('RecoverMissedDeliveries', () => {
  it('takes a missed delivery as if it had arrived, signature and all', async () => {
    const { recovering, deliveries, accepting } = setup();

    await recovering.recover();

    expect(accepting.execute).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        integration: 'github',
        addressedTo: null,
        delivered: {
          headers: { 'x-github-delivery': 'review-178' },
          body: { action: 'submitted' },
          raw: new Uint8Array([1]),
        },
        causeFiringId: null,
      }),
    );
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
});
