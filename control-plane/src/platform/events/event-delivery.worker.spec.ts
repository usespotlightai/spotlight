import type { EventDelivery } from '@platform/events/event-delivery';
import { EventDeliveryWorker } from '@platform/events/event-delivery.worker';
import type { EventOutbox } from '@platform/events/event-outbox';
import type { DeliveryLane } from '@platform/events/event-subscribers';
import { BackgroundWork } from '@platform/workers/background-work';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const logger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

describe('EventDeliveryWorker', () => {
  it('keeps delivering to the subscribers of the contexts while the sinks lane waits for a slow receiver', async () => {
    const lanes: DeliveryLane[] = [];
    let release = () => undefined as void;
    const holding = new Promise<void>((resolve) => {
      release = resolve;
    });
    const delivery = partial<EventDelivery>({
      processDue: vi.fn(async (lane: DeliveryLane) => {
        lanes.push(lane);

        if (lane === 'sinks') {
          await holding;
        }

        return 0;
      }),
    });
    const worker = new EventDeliveryWorker(
      delivery,
      partial<EventOutbox>({}),
      logger,
    );

    const settled = () => new Promise((resolve) => setImmediate(resolve));
    const first = worker.tick();
    await settled();
    await worker.tick();
    await worker.tick();

    expect(lanes).toEqual(['contexts', 'sinks', 'contexts', 'contexts']);

    release();
    await first;

    expect(lanes.filter((each) => each === 'sinks')).toHaveLength(2);
  });

  it('delivers an event a background job recorded as live work, since the pass carries every context’s events', async () => {
    let recorded = () => undefined as void;
    const seen: boolean[] = [];
    const delivery = partial<EventDelivery>({
      processDue: vi.fn(async () => {
        seen.push(BackgroundWork.running);

        return 0;
      }),
    });
    const worker = new EventDeliveryWorker(
      delivery,
      partial<EventOutbox>({
        onRecorded: (listener: () => void) => {
          recorded = listener;

          return () => undefined;
        },
      }),
      logger,
    );
    worker.onModuleInit();

    await BackgroundWork.run(async () => {
      recorded();
    });
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    expect(seen).toEqual([false, false]);
  });
});
