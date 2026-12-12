// What keeping one answer costs beside its value: its key, and the map's entry for it.
const ENTRY_COST = 64;

/** Answers GitHub gave for things that never change once written (a blob, or a tree or file at a commit), kept in memory up to a total size; the least recently used go first. */
export class RecentReads<T> {
  readonly #kept = new Map<
    string,
    { readonly value: T; readonly size: number }
  >();

  #size = 0;

  constructor(
    private readonly capacity: number,
    private readonly sizeOf: (value: T) => number,
  ) {}

  get(key: string): T | undefined {
    const found = this.#kept.get(key);

    if (!found) {
      return undefined;
    }

    this.#kept.delete(key);
    this.#kept.set(key, found);

    return found.value;
  }

  set(key: string, value: T): void {
    // An answer that holds nothing, such as a file that is not there, still costs its key: without it, such answers would pile up unbounded.
    const size = this.sizeOf(value) + key.length + ENTRY_COST;

    if (size > this.capacity) {
      return;
    }

    this.forget(key);
    this.#kept.set(key, { value, size });
    this.#size += size;

    for (const [oldest] of this.#kept) {
      if (this.#size <= this.capacity) {
        break;
      }

      this.forget(oldest);
    }
  }

  private forget(key: string): void {
    const found = this.#kept.get(key);

    if (found) {
      this.#kept.delete(key);
      this.#size -= found.size;
    }
  }
}

/** Does the work for each item a few at a time, in order, and starts no more once one fails. */
export const inTurns = async <T, R>(
  items: readonly T[],
  width: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> => {
  const results: R[] = [];
  const queue = items.entries();
  let failed = false;

  const worker = async (): Promise<void> => {
    for (const [at, item] of queue) {
      if (failed) {
        return;
      }

      try {
        results[at] = await work(item);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(width, items.length) }, worker),
  );

  return results;
};
