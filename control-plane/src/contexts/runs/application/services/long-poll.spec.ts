import { LongPoll } from '@runs/application/services/long-poll';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const polling = (telemetry = telemetryInMemory()) => {
  let now = new Date('2026-11-01T12:00:00Z');
  const clock = {
    now: () => now,
    sleep: async (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };

  return new LongPoll(clock, telemetry, 2_000);
};

describe('LongPoll', () => {
  it('tries again until it finds something', async () => {
    const poll = polling();
    const attempt = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('run_1');

    await expect(poll.polled(attempt)).resolves.toBe('run_1');
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it('gives nothing once the window ends', async () => {
    const poll = polling();
    const attempt = vi.fn(async () => null);

    await expect(poll.polled(attempt)).resolves.toBeNull();
    expect(attempt).toHaveBeenCalledTimes(5);
  });

  it('traces only the first attempt', async () => {
    const telemetry = telemetryInMemory();
    let inUntraced = false;
    vi.spyOn(telemetry, 'untraced').mockImplementation(async (work) => {
      inUntraced = true;
      try {
        return await work();
      } finally {
        inUntraced = false;
      }
    });
    const traced: boolean[] = [];
    const results = [null, null, 'run_1'];
    const attempt = async () => {
      traced.push(!inUntraced);
      return results[traced.length - 1] ?? null;
    };

    await expect(polling(telemetry).polled(attempt)).resolves.toBe('run_1');
    expect(traced).toEqual([true, false, false]);
  });

  it('claims nothing after it stops', async () => {
    const poll = polling();
    const attempt = vi.fn(async () => 'run_1');

    poll.stop();

    await expect(poll.polled(attempt)).resolves.toBeNull();
    expect(attempt).not.toHaveBeenCalled();
  });

  it('ends a poll that waits when it stops', async () => {
    const poll = polling();
    const attempt = vi.fn(async () => {
      poll.stop();
      return null;
    });

    await expect(poll.polled(attempt)).resolves.toBeNull();
    expect(attempt).toHaveBeenCalledTimes(1);
  });
});
