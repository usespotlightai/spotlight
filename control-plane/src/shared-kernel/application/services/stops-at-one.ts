// A database that is down stops at any entry. One entry that stops its job so often without working in between may bring the outage about itself, as by asking for more memory than there is, so it counts as failed on its own.
const MOST = 5;

// More than any job works on at once. Past it, the entry that stopped longest ago is forgotten, as it may be gone.
const REMEMBERED = 1_000;

/** Tells an outage that one entry may bring about from one that would stop at any. Each entry is counted for itself, as several may be worked on at once. */
export class StopsAtOne {
  readonly #times = new Map<string, number>();

  /** Counts an outage at this entry, and says whether it stopped there too often. */
  tooOftenAt(key: string): boolean {
    const times = (this.#times.get(key) ?? 0) + 1;

    this.#times.delete(key);

    if (times >= MOST) {
      return true;
    }

    this.#times.set(key, times);
    this.forgetOldest();

    return false;
  }

  passed(key: string): void {
    this.#times.delete(key);
  }

  private forgetOldest(): void {
    for (const key of this.#times.keys()) {
      if (this.#times.size <= REMEMBERED) {
        return;
      }

      this.#times.delete(key);
    }
  }
}
