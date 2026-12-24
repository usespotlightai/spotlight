import { fullPoolWaitMs } from '@runners/domain/services/full-pool-wait';

interface Held {
  // When the last 429 came.
  readonly saidAt: number;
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

    // Calls made together can each answer 429. The longest wait among them holds.
    this.#held.set(poolId, {
      saidAt: at,
      until: Math.max(
        last?.until ?? 0,
        at + fullPoolWaitMs(retryAfterMs, streak),
      ),
      streak,
    });
  }

  // The pool took the work of a call made then, so it had room then. It tells nothing about a 429 that came after the call was made.
  noteAccepted(poolId: string, calledAt: Date): void {
    const held = this.#held.get(poolId);

    if (held !== undefined && calledAt.getTime() >= held.saidAt) {
      this.#held.delete(poolId);
    }
  }

  holds(poolId: string, now: Date): boolean {
    const held = this.#held.get(poolId);

    return held !== undefined && now.getTime() < held.until;
  }
}
