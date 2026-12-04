import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import type {
  WorkSignalsPort,
  WorkTopic,
} from '@shared-kernel/application/ports/work-signals.port';

const POLL_WINDOW_MS = 10_000;
const MIN_GAP_MS = 500;

class Heard {
  #signalled = false;
  #wake: (() => void) | null = null;

  signalled(): void {
    this.#signalled = true;
    this.#wake?.();
  }

  any(): boolean {
    return this.#signalled;
  }

  forget(): void {
    this.#signalled = false;
  }

  wakes(wake: (() => void) | null): void {
    this.#wake = wake;
  }
}

export class LongPoll {
  private readonly gapMs: number;
  readonly #waiting = new Set<() => void>();
  #stopped = false;

  constructor(
    private readonly clock: ClockPort,
    private readonly telemetry: TelemetryPort,
    private readonly signals: WorkSignalsPort,
    private readonly windowMs: number = POLL_WINDOW_MS,
  ) {
    this.gapMs = Math.min(MIN_GAP_MS, windowMs);
  }

  stop(): void {
    this.#stopped = true;

    for (const wake of this.#waiting) {
      wake();
    }
  }

  private stopped(): boolean {
    return this.#stopped;
  }

  deadline(): Date {
    return new Date(this.clock.now().getTime() + this.windowMs);
  }

  async polled<T extends object | string>(
    attempt: () => Promise<T | null>,
    wakeOn: readonly WorkTopic[],
    until: Date = this.deadline(),
  ): Promise<T | null> {
    const deadline = until.getTime();
    const heard = new Heard();
    const unwatch = this.signals.watch(wakeOn, () => heard.signalled());

    try {
      for (let first = true; ; first = false) {
        if (this.stopped()) {
          return null;
        }

        heard.forget();
        const triedAt = this.clock.now().getTime();
        const found = first
          ? await attempt()
          : await this.telemetry.untraced(attempt);

        if (found !== null || this.clock.now().getTime() >= deadline) {
          return found;
        }

        if (!heard.any()) {
          await this.slept(deadline, (resume) => heard.wakes(resume));
          heard.wakes(null);
        }

        const next = triedAt + this.gapMs;

        if (this.stopped() || !heard.any() || next >= deadline) {
          return null;
        }

        await this.slept(next);
      }
    } finally {
      unwatch();
    }
  }

  private async slept(
    until: number,
    resumeWith: (resume: () => void) => void = () => undefined,
  ): Promise<void> {
    const remaining = until - this.clock.now().getTime();

    if (this.stopped() || remaining <= 0) {
      return;
    }

    const cancel = new AbortController();
    let resume: () => void = () => undefined;

    await new Promise<void>((resolve) => {
      resume = () => {
        cancel.abort();
        resolve();
      };
      this.#waiting.add(resume);
      resumeWith(resume);
      this.clock.sleep(remaining, cancel.signal).then(resolve, resolve);
    });

    this.#waiting.delete(resume);
  }
}
