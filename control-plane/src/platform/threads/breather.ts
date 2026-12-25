import { setImmediate as turn } from 'node:timers/promises';

const LONGEST_MS = 25;

/** Lets the thread do its other work between the pieces of a long one, once a piece of time has passed. */
export class Breather {
  #since = performance.now();

  // One for all who wait, so that none of them is overtaken.
  #turn: Promise<void> | null = null;

  async pause(): Promise<void> {
    if (this.#turn === null) {
      if (performance.now() - this.#since < LONGEST_MS) {
        return;
      }

      this.#turn = this.next();
    }

    await this.#turn;
  }

  private async next(): Promise<void> {
    await turn();
    this.#since = performance.now();
    this.#turn = null;
  }
}
