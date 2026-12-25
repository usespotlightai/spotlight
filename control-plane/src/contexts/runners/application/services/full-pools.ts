import {
  type HoldAnswer,
  ProvisionHold,
} from '@runners/domain/value-objects/provision-hold.vo';

// The push pools whose provision URL answered 429, and until when Spotlight leaves each alone. Kept in memory: after a restart, or on another instance, a full pool costs one more call, which it answers 429 again.
export class FullPools {
  readonly #held = new Map<string, ProvisionHold>();

  noteFull(poolId: string, answer: HoldAnswer): void {
    this.#held.set(
      poolId,
      this.#held.get(poolId)?.after(answer) ?? ProvisionHold.first(answer),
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
