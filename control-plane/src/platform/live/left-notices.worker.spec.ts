import { LeftNoticesWorker } from '@platform/live/left-notices.worker';
import type { LiveNotices } from '@platform/live/live-notices';
import type { Leadership } from '@platform/redis/leadership';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-23T09:00:00.000Z');

const working = (held: boolean, publishLeft: LiveNotices['publishLeft']) => {
  const error = vi.fn();
  const worker = new LeftNoticesWorker(
    partial<LiveNotices>({ publishLeft }),
    partial<Leadership>({ held: () => held }),
    partial<ClockPort>({ now: () => NOW }),
    partial<LoggerPort>({ warn: vi.fn(), error }),
  );

  return { worker, error };
};

describe('LeftNoticesWorker', () => {
  it('publishes only the notices that waited longer than a live writer needs', async () => {
    const publishLeft = vi.fn(async () => 2);
    await working(true, publishLeft).worker.tick();

    expect(publishLeft).toHaveBeenCalledWith(
      new Date('2026-12-23T08:59:55.000Z'),
      expect.any(Number),
    );
  });

  it('leaves the work to the instance that leads', async () => {
    const publishLeft = vi.fn(async () => 0);
    await working(false, publishLeft).worker.tick();

    expect(publishLeft).not.toHaveBeenCalled();
  });

  it('tries again at the next tick after a failure', async () => {
    const publishLeft = vi
      .fn<LiveNotices['publishLeft']>()
      .mockRejectedValueOnce(new Error('database gone'))
      .mockResolvedValue(1);
    const { worker, error } = working(true, publishLeft);
    await worker.tick();
    await worker.tick();

    expect(error).toHaveBeenCalledTimes(1);
    expect(publishLeft).toHaveBeenCalledTimes(2);
  });
});
