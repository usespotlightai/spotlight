import { InMemoryWorkSignals } from '@platform/signals/in-memory-work-signals';
import { LongPoll } from '@runs/application/services/long-poll';
import { virtualClock } from '@runs/application/services/virtual-clock.fake-spec';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import {
  callsIn,
  workIn,
} from '@shared-kernel/application/ports/work-signals.port';
import { describe, expect, it, vi } from 'vitest';

const WINDOW_MS = 10_000;
const WORK = [workIn('ws_1')];

const polling = (telemetry = telemetryInMemory()) => {
  const clock = virtualClock();
  const signals = new InMemoryWorkSignals();

  return {
    clock,
    signals,
    poll: new LongPoll(clock, telemetry, signals, WINDOW_MS),
  };
};

describe('LongPoll', () => {
  it('gives what the first attempt finds without waiting', async () => {
    const { poll } = polling();
    const attempt = vi.fn(async () => 'run_1');

    await expect(poll.polled(attempt, WORK)).resolves.toBe('run_1');
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it('tries once and gives nothing when no signal comes before the window ends', async () => {
    const { poll, clock } = polling();
    const attempt = vi.fn(async () => null);

    const polled = poll.polled(attempt, WORK);
    await clock.advanceTo(clock.start + WINDOW_MS);

    await expect(polled).resolves.toBeNull();
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it('tries again when a watched topic is signalled while it waits', async () => {
    const { poll, clock, signals } = polling();
    const attempt = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('run_1');

    const polled = poll.polled(attempt, WORK);
    await clock.advanceTo(clock.start + 3_000);
    signals.signal(WORK);
    await clock.advanceTo(clock.start + 3_000);

    await expect(polled).resolves.toBe('run_1');
    expect(attempt).toHaveBeenCalledTimes(2);
    expect(clock.at()).toBe(clock.start + 3_000);
  });

  it('tries again when a signal comes while an attempt reads', async () => {
    const { poll, clock, signals } = polling();
    const attempt = vi
      .fn<() => Promise<string | null>>()
      .mockImplementationOnce(async () => {
        signals.signal(WORK);
        return null;
      })
      .mockResolvedValueOnce('run_1');

    const polled = poll.polled(attempt, WORK);
    await clock.advanceTo(clock.start + 500);

    await expect(polled).resolves.toBe('run_1');
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it('keeps waiting when another topic is signalled', async () => {
    const { poll, clock, signals } = polling();
    const attempt = vi.fn(async () => null);

    const polled = poll.polled(attempt, WORK);
    await clock.advanceTo(clock.start + 1_000);
    signals.signal([callsIn('ws_1'), workIn('ws_2')]);
    await clock.advanceTo(clock.start + WINDOW_MS);

    await expect(polled).resolves.toBeNull();
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it('stops watching once it answers', async () => {
    const { poll, clock, signals } = polling();
    const attempt = vi.fn(async () => null);

    const polled = poll.polled(attempt, WORK);
    await clock.advanceTo(clock.start + WINDOW_MS);
    await polled;
    signals.signal(WORK);
    await clock.settled();

    expect(attempt).toHaveBeenCalledTimes(1);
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
    const { poll, clock, signals } = polling(telemetry);
    const traced: boolean[] = [];
    const attempt = async () => {
      traced.push(!inUntraced);
      return traced.length === 2 ? 'run_1' : null;
    };

    const polled = poll.polled(attempt, WORK);
    await clock.advanceTo(clock.start + 1_000);
    signals.signal(WORK);
    await clock.advanceTo(clock.start + 1_000);

    await expect(polled).resolves.toBe('run_1');
    expect(traced).toEqual([true, false]);
  });

  it('claims nothing after it stops', async () => {
    const { poll } = polling();
    const attempt = vi.fn(async () => 'run_1');

    poll.stop();

    await expect(poll.polled(attempt, WORK)).resolves.toBeNull();
    expect(attempt).not.toHaveBeenCalled();
  });

  it('ends a waiting poll at once when it stops', async () => {
    const { poll, clock } = polling();
    const attempt = vi.fn(async () => null);

    const polled = poll.polled(attempt, WORK);
    await clock.settled();
    poll.stop();

    await expect(polled).resolves.toBeNull();
    expect(clock.at()).toBe(clock.start);
  });

  it('ends at once when it stops while an attempt reads', async () => {
    const { poll, clock } = polling();
    const attempt = vi.fn(async () => {
      poll.stop();
      return null;
    });

    await expect(poll.polled(attempt, WORK)).resolves.toBeNull();
    expect(clock.at()).toBe(clock.start);
  });

  it('ends at once when it stops between a signal and the next try', async () => {
    const { poll, clock, signals } = polling();
    const attempt = vi.fn(async () => {
      signals.signal(WORK);
      return null;
    });

    const polled = poll.polled(attempt, WORK);
    await clock.settled();
    poll.stop();

    await expect(polled).resolves.toBeNull();
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(clock.at()).toBe(clock.start);
  });
});
