// Soon after a run that was cut short, and later each time it is again, as whatever cuts it short may last.
const AGAIN_AFTER_MS = 60_000;

/** Runs a piece of work once in each period. One that was cut short runs again after a minute, then two, four and so on, up to a whole period. */
export class EverySoOften {
  #dueAt = 0;

  #cutShort = 0;

  constructor(private readonly everyMs: number) {}

  async run(now: Date, work: () => Promise<void>): Promise<void> {
    if (now.getTime() < this.#dueAt) {
      return;
    }

    this.#dueAt =
      now.getTime() +
      Math.min(AGAIN_AFTER_MS * 2 ** this.#cutShort, this.everyMs);
    this.#cutShort += 1;
    await work();
    this.#cutShort = 0;
    this.#dueAt = now.getTime() + this.everyMs;
  }
}
