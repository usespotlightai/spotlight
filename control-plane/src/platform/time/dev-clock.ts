import type { SystemClock } from '@platform/time/system-clock';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

export const DEV_CLOCK = Symbol('DEV_CLOCK');

const UNIT_MS: Readonly<Record<string, number>> = {
  m: 60_000,
  h: 60 * 60_000,
  d: 24 * 60 * 60_000,
};

// "8d", "12h" or "90m", or null for anything else.
export const devClockStepOf = (raw: unknown): number | null => {
  const matched =
    typeof raw === 'string' ? /^(\d{1,6})(m|h|d)$/.exec(raw.trim()) : null;
  const step = matched ? Number(matched[1]) * UNIT_MS[matched[2]] : 0;

  return step > 0 ? step : null;
};

// Where the dev clock keeps how far it runs ahead, so app_now() in the database moves with it.
export interface DevClockStore {
  aheadMs(): Promise<number>;
  advance(byMs: number, at: Date): Promise<number>;
  rewind(): Promise<void>;
}

// Dev only: real time plus how far QA moved it forward.
export class DevClock implements ClockPort {
  #aheadMs = 0;

  constructor(
    private readonly real: SystemClock,
    private readonly store: DevClockStore,
    private readonly logger: LoggerPort,
  ) {}

  async load(): Promise<this> {
    this.#aheadMs = await this.store.aheadMs();
    this.logger.warn(
      { aheadMs: this.#aheadMs, now: this.now().toISOString() },
      'Dev clock is on: Spotlight runs on a clock QA can move forward. Never use it in production, and reset it before turning it off, since the database keeps running ahead',
    );
    return this;
  }

  get aheadMs(): number {
    return this.#aheadMs;
  }

  now(): Date {
    return new Date(this.real.now().getTime() + this.#aheadMs);
  }

  sleep(ms: number, cancelled?: AbortSignal): Promise<void> {
    return this.real.sleep(ms, cancelled);
  }

  async advance(byMs: number): Promise<void> {
    this.#aheadMs = await this.store.advance(byMs, this.real.now());
    this.logger.warn(
      { byMs, aheadMs: this.#aheadMs, now: this.now().toISOString() },
      'Dev clock moved forward',
    );
  }

  async rewind(): Promise<void> {
    await this.store.rewind();
    this.#aheadMs = 0;
    this.logger.warn(
      {},
      'Dev clock is back on real time. Rows stamped while it ran ahead stay in the future',
    );
  }
}
