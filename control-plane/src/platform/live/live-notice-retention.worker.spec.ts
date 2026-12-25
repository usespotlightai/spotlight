import type { LiveNoticeLogPort } from '@platform/live/live-notice-log.port';
import { LiveNoticeRetentionWorker } from '@platform/live/live-notice-retention.worker';
import type { Leadership } from '@platform/redis/leadership';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const working = (prune: LiveNoticeLogPort['prune']) => {
  const info = vi.fn();
  const error = vi.fn();
  const worker = new LiveNoticeRetentionWorker(
    partial<LiveNoticeLogPort>({ prune }),
    partial<Leadership>({ held: () => true }),
    partial<ClockPort>({ now: () => new Date('2026-12-24T09:00:00.000Z') }),
    partial<LoggerPort>({ info, error }),
  );

  return { worker, info, error };
};

describe('LiveNoticeRetentionWorker', () => {
  it('says how many live notices it deleted, and nothing when there were none', async () => {
    const prune = vi
      .fn<LiveNoticeLogPort['prune']>()
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(3);
    const { worker, info } = working(prune);

    await worker.tick();
    expect(info).not.toHaveBeenCalled();

    await worker.tick();
    expect(info).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledWith({ deleted: 3 }, expect.any(String));
  });

  it('reports the error of a sweep that failed', async () => {
    const gone = new Error('database gone');
    const { worker, info, error } = working(async () => {
      throw gone;
    });

    await worker.tick();

    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith({ err: gone }, expect.any(String));
    expect(info).not.toHaveBeenCalled();
  });
});
