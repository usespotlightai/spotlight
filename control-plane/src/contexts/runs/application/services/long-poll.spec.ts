import { InMemoryWorkSignals } from '@platform/signals/in-memory-work-signals';
import { LongPoll } from '@runs/application/services/long-poll';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import {
  callsIn,
  workIn,
} from '@shared-kernel/application/ports/work-signals.port';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';

const WINDOW_MS = 10_000;
const WORK = [workIn('ws_1')];

interface Sleeper {
  readonly until: number;
  readonly wake: () => void;
}

const virtualClock = () => {
  let now = Date.parse('2026-11-01T12:00:00Z');
  const sleepers = new Set<Sleeper>();
  const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

  return {
    start: now,
    now: () => new Date(now),
    at: () => now,
    sleep: (ms: number, cancelled?: AbortSignal) =>
      new Promise<void>((resolve) => {
        const sleeper: Sleeper = {
          until: now + ms,
          wake: () => {
            sleepers.delete(sleeper);
            resolve();
          },
        };
        sleepers.add(sleeper);
        cancelled?.addEventListener('abort', sleeper.wake);
      }),
    settled,
    async advanceTo(time: number) {
      await settled();

      for (;;) {
        const due = [...sleepers]
          .filter((each) => each.until <= time)
          .sort((a, b) => a.until - b.until);

        if (due.length === 0) {
          break;
        }

        const next = due[0];

        now = Math.max(now, next.until);
        next.wake();
        await settled();
      }

      now = Math.max(now, time);
      await settled();
    },
  };
};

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

  it('tries again after every signal that leaves room for a try, never sooner than 500 ms after the last try', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.integer({ min: 0, max: WINDOW_MS - 1 }), {
          maxLength: 12,
        }),
        async (signalAt) => {
          const { poll, clock, signals } = polling();
          const tries: number[] = [];
          const attempt = async () => {
            tries.push(clock.at() - clock.start);
            return null;
          };

          const polled = poll.polled(attempt, WORK);

          for (const at of [...signalAt].sort((a, b) => a - b)) {
            await clock.advanceTo(clock.start + at);
            signals.signal(WORK);
          }

          await clock.advanceTo(clock.start + WINDOW_MS);
          await polled;

          const gaps = tries.slice(1).map((at, index) => at - tries[index]);
          const unanswered = signalAt.filter(
            (at) =>
              at + 500 <= WINDOW_MS && !tries.some((tried) => tried >= at),
          );

          expect(Math.max(...tries)).toBeLessThanOrEqual(WINDOW_MS);
          expect(gaps.filter((gap) => gap < 500)).toEqual([]);
          expect(unanswered).toEqual([]);
        },
      ),
      { numRuns: 200 },
    );
  });
});
