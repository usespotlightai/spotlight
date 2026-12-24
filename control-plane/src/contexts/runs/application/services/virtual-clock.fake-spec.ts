import type { ClockPort } from '@shared-kernel/application/ports/clock.port';

interface Sleeper {
  readonly until: number;
  readonly wake: () => void;
}

interface VirtualClock extends ClockPort {
  readonly start: number;
  at(): number;
  settled(): Promise<void>;
  advanceTo(time: number): Promise<void>;
}

// A clock that moves only when a test says so, and wakes each sleeper on the way at its own time.
export const virtualClock = (): VirtualClock => {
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
