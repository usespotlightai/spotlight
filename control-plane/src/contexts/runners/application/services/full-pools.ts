import { fullPoolWaitMs } from '@runners/domain/services/full-pool-wait';

interface Held {
  readonly until: number;
  readonly streak: number;
}

// A 429 counts toward the streak only while the last hold ended less than this long ago.
const STREAK_GAP_MS = 60_000;

// The push pools whose provision URL answered 429, and until when Spotlight leaves each alone. Kept in memory: after a restart, or on another instance, a full pool costs one more call, which it answers 429 again.
export class FullPools {
  readonly #held = new Map<string, Held>();

  noteFull(
    poolId: string,
    answeredAt: Date,
    retryAfterMs: number | null,
  ): void {
    const at = answeredAt.getTime();
    const last = this.#held.get(poolId);
    const streak =
      last !== undefined && at - last.until < STREAK_GAP_MS
        ? last.streak + 1
        : 1;

    this.#held.set(poolId, {
      until: at + fullPoolWaitMs(retryAfterMs, streak),
      streak,
    });
  }

  clear(poolId: string): void {
    this.#held.delete(poolId);
  }

  holds(poolId: string, now: Date): boolean {
    const held = this.#held.get(poolId);

    return held !== undefined && now.getTime() < held.until;
  }
}
