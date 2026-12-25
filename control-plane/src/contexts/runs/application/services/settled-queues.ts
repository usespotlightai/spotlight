// The longest that the reason of a wait stays wrong after a server with other settings noted its own.
const LOOK_AGAIN_MS = 10 * 60_000;

// The fractional part of the golden ratio. Its multiples, without their whole part, spread evenly over 0 to 1.
const EVEN_STEP = (Math.sqrt(5) - 1) / 2;

interface Settled {
  readonly inputs: string;
  readonly againAt: number;
}

// The queues that Spotlight read whole and could place nothing of. The inputs are all that decides it, by the settings of this server. Another server can have other settings during a deploy, and then notes other reasons on the same runs, so each queue is due for another look after some minutes.
export class SettledQueues {
  readonly #settled = new Map<string, Settled>();

  #turn = 0;

  isSettledWith(workspace: string, inputs: string): boolean {
    return this.#settled.get(workspace)?.inputs === inputs;
  }

  isDueAgain(workspace: string, now: Date): boolean {
    const settled = this.#settled.get(workspace);

    return settled === undefined || settled.againAt <= now.getTime();
  }

  // After a start all queues settle at about the same moment. Each is due at a time of its own in the second half of the period, so that they are not all read again at once.
  settle(workspace: string, inputs: string, now: Date): void {
    this.#turn = (this.#turn + EVEN_STEP) % 1;
    this.#settled.set(workspace, {
      inputs,
      againAt: now.getTime() + (LOOK_AGAIN_MS * (1 + this.#turn)) / 2,
    });
  }

  forget(workspace: string): void {
    this.#settled.delete(workspace);
  }

  keepOnly(workspaces: ReadonlySet<string>): void {
    for (const workspace of this.#settled.keys()) {
      if (!workspaces.has(workspace)) {
        this.#settled.delete(workspace);
      }
    }
  }
}
