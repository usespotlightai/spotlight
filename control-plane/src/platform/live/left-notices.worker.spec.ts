import { LeftNoticesWorker } from '@platform/live/left-notices.worker';
import type { LiveNotices } from '@platform/live/live-notices';
import type { Leadership } from '@platform/redis/leadership';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-23T09:00:00.000Z');

const working = (
  held: boolean,
  publishLeft: LiveNotices['publishLeft'],
  tellAgain: LiveNotices['tellAgain'] = async (_from, before) => before,
) => {
  const error = vi.fn();
  const on = { held, now: NOW };
  const worker = new LeftNoticesWorker(
    partial<LiveNotices>({ publishLeft, tellAgain }),
    partial<Leadership>({ held: () => on.held }),
    partial<ClockPort>({ now: () => on.now }),
    partial<LoggerPort>({ warn: vi.fn(), error }),
  );

  return { worker, error, on };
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

  const at = (seconds: number) => new Date(NOW.getTime() + seconds * 1_000);

  it('tells the last changes again from where it stopped, and from a minute back when it begins to lead', async () => {
    const tellAgain = vi.fn<LiveNotices['tellAgain']>(
      async (_from, before) => before,
    );
    const { worker, on } = working(true, async () => 0, tellAgain);

    await worker.tick();
    on.now = at(5);
    await worker.tick();
    on.held = false;
    await worker.tick();
    on.held = true;
    on.now = at(20);
    await worker.tick();

    expect(
      tellAgain.mock.calls.map(([from, before]) => [from, before]),
    ).toEqual([
      [at(-60), at(-5)],
      [at(-5), at(0)],
      [at(-40), at(15)],
    ]);
  });

  it('goes on where a full batch ended, and never further back than a minute', async () => {
    const tellAgain = vi.fn<LiveNotices['tellAgain']>(async () => at(-50));
    const { worker, on } = working(true, async () => 0, tellAgain);

    await worker.tick();
    on.now = at(5);
    await worker.tick();
    on.now = at(30);
    await worker.tick();

    expect(tellAgain.mock.calls.map(([from]) => from)).toEqual([
      at(-60),
      at(-50),
      at(-30),
    ]);
  });

  it('tells them again also where the ones left behind could not be published, and takes up the same time after a failure', async () => {
    const tellAgain = vi
      .fn<LiveNotices['tellAgain']>()
      .mockResolvedValueOnce(at(-5))
      .mockRejectedValueOnce(new Error('database gone'))
      .mockResolvedValue(at(5));
    const { worker, error, on } = working(
      true,
      async () => {
        throw new Error('database gone');
      },
      tellAgain,
    );

    await worker.tick();
    on.now = at(5);
    await worker.tick();
    on.now = at(10);
    await worker.tick();

    expect(tellAgain.mock.calls.map(([from]) => from)).toEqual([
      at(-60),
      at(-5),
      at(-5),
    ]);
    expect(error).toHaveBeenCalledTimes(4);
  });
});
