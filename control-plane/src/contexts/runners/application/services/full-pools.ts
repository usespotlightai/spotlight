import {
  type FullAnswer,
  FullPoolHold,
} from '@runners/domain/value-objects/full-pool-hold.vo';

// The push pools whose provision URL answered 429, and until when Spotlight leaves each alone. Kept in memory: after a restart, or on another instance, a full pool costs one more call, which it answers 429 again.
export class FullPools {
  readonly #held = new Map<string, FullPoolHold>();

  noteFull(poolId: string, answer: FullAnswer): void {
    this.#held.set(
      poolId,
      this.#held.get(poolId)?.after(answer) ?? FullPoolHold.first(answer),
    );
  }

  noteAccepted(poolId: string, calledAt: Date): void {
    if (this.#held.get(poolId)?.isOverOnceAccepted(calledAt)) {
      this.#held.delete(poolId);
    }
  }

  holds(poolId: string, now: Date): boolean {
    return this.#held.get(poolId)?.holdsAt(now) ?? false;
  }
}
