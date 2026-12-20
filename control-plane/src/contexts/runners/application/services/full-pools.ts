import { fullPoolWaitMs } from '@runners/domain/services/full-pool-backoff';

interface Held {
  readonly until: number;
  readonly inARow: number;
}

// The push pools whose provision URL answered 429, and until when Spotlight leaves each alone. Kept in memory: after a restart, or on another instance, a full pool costs one more call, which it answers 429 again.
export class FullPools {
  readonly #held = new Map<string, Held>();

  answeredFull(poolId: string, at: Date, retryAfterMs: number | null): void {
    const inARow = (this.#held.get(poolId)?.inARow ?? 0) + 1;

    this.#held.set(poolId, {
      until: at.getTime() + fullPoolWaitMs(retryAfterMs, inARow),
      inARow,
    });
  }

  accepted(poolId: string): void {
    this.#held.delete(poolId);
  }

  holds(poolId: string, now: Date): boolean {
    const held = this.#held.get(poolId);

    return held !== undefined && now.getTime() < held.until;
  }
}
