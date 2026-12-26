type Leave = () => void;

/** So many may be inside at once. The others wait for a place in the order they came. */
export class Places {
  #free: number;

  readonly #waiting = new Set<(leave: Leave) => void>();

  constructor(places: number) {
    this.#free = places;
  }

  /** What gives the place back, or null when there was none in that time. */
  async take(withinMs: number): Promise<Leave | null> {
    if (this.#free > 0) {
      this.#free -= 1;

      return this.leaving();
    }

    return new Promise((resolve) => {
      const enter = (leave: Leave): void => {
        clearTimeout(timer);
        resolve(leave);
      };
      const timer = setTimeout(() => {
        this.#waiting.delete(enter);
        resolve(null);
      }, withinMs);

      this.#waiting.add(enter);
    });
  }

  private leaving(): Leave {
    let left = false;

    return () => {
      if (left) {
        return;
      }

      left = true;
      this.next();
    };
  }

  private next(): void {
    for (const enter of this.#waiting) {
      this.#waiting.delete(enter);
      enter(this.leaving());

      return;
    }

    this.#free += 1;
  }
}
