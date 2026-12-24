import type { HeldNotice } from '@platform/live/change-notices';
import type { LiveFeedPort } from '@platform/live/live-feed.port';
import type { LiveNoticeLogPort } from '@platform/live/live-notice-log.port';
import { LiveNotices } from '@platform/live/live-notices';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const notice = (id: number): HeldNotice => ({
  id,
  channel: 'workspace:ws_1',
  topic: 'task',
  ids: {},
});

describe('LiveNotices', () => {
  it('says how many of the changes left behind it published', async () => {
    const live = new LiveNotices(
      partial<LiveFeedPort>({ publish: vi.fn() }),
      partial<LiveNoticeLogPort>({
        appendLeft: async () => [
          { ...notice(1), sequence: 1 },
          { ...notice(2), sequence: 2 },
        ],
      }),
      partial<LoggerPort>({}),
    );

    expect(await live.publishLeft(new Date(0), 500)).toBe(2);
  });

  it('tells the last changes again under their sequences, and says how far it came', async () => {
    const publish = vi.fn();
    const at = new Date('2026-12-24T09:00:00.000Z');
    const before = new Date('2026-12-24T09:00:10.000Z');
    const { id: _id, ...change } = notice(1);
    const live = new LiveNotices(
      partial<LiveFeedPort>({ publish }),
      partial<LiveNoticeLogPort>({
        lastNumbered: async () => [{ ...change, sequence: 4, recordedAt: at }],
      }),
      partial<LoggerPort>({}),
    );

    expect(await live.tellAgain(at, before, 2)).toEqual(before);
    expect(await live.tellAgain(at, before, 1)).toEqual(at);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledWith('workspace:ws_1', {
      type: 'changed',
      data: { channel: 'workspace:ws_1', topic: 'task', ids: {}, sequence: 4 },
    });
  });

  it('warns of the error when the changes could not be numbered', async () => {
    const gone = new Error('database gone');
    const warn = vi.fn();
    const publish = vi.fn();
    const live = new LiveNotices(
      partial<LiveFeedPort>({ publish }),
      partial<LiveNoticeLogPort>({
        append: async () => {
          throw gone;
        },
      }),
      partial<LoggerPort>({ warn }),
    );

    live.publish([notice(1)]);
    await vi.waitFor(() => {
      expect(publish).toHaveBeenCalledTimes(1);
    });

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith({ err: gone }, expect.any(String));
  });
});
