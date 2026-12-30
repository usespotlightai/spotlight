import type {
  Effect,
  EffectRecord,
  EffectsPort,
} from '@shared-kernel/application/ports/effects.port';
import { canonicalJson } from '@shared-kernel/domain/canonical-json';

interface Row {
  readonly request: string;
  readonly startedAt: Date;
  readonly settled: { readonly result: unknown } | null;
}

const keyOf = (effect: Effect): string =>
  `${effect.scope}\n${effect.key ?? `request:${canonicalJson(effect.request)}`}`;

export class InMemoryEffects implements EffectsPort {
  readonly rows = new Map<string, Row>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  async find(effect: Effect): Promise<EffectRecord> {
    return this.recordOf(effect);
  }

  private recordOf(effect: Effect): EffectRecord {
    const row = this.rows.get(keyOf(effect));

    if (!row) {
      return { state: 'none' };
    }

    return row.settled
      ? {
          state: 'settled',
          result: row.settled.result,
          sameRequest: row.request === canonicalJson(effect.request),
        }
      : { state: 'started', startedAt: row.startedAt };
  }

  // Checks and sets in one go, as the database does: of two calls in step, one gets the claim.
  async claim(effect: Effect): Promise<EffectRecord> {
    const earlier = this.recordOf(effect);

    if (earlier.state === 'none') {
      this.rows.set(keyOf(effect), {
        request: canonicalJson(effect.request),
        startedAt: this.now(),
        settled: null,
      });
    }

    return earlier;
  }

  async settle(effect: Effect, result: unknown): Promise<void> {
    const row = this.rows.get(keyOf(effect));

    if (row && !row.settled) {
      this.rows.set(keyOf(effect), {
        ...row,
        settled: { result: JSON.parse(JSON.stringify(result ?? null)) },
      });
    }
  }

  async release(effect: Effect, startedAt?: Date): Promise<void> {
    const row = this.rows.get(keyOf(effect));

    if (row && !row.settled && (!startedAt || row.startedAt <= startedAt)) {
      this.rows.delete(keyOf(effect));
    }
  }

  async scopesUnder(scopePrefix: string): Promise<readonly string[]> {
    const scopes = [...this.rows.keys()].map((key) => key.split('\n')[0] ?? '');

    return [...new Set(scopes)].filter((scope) =>
      scope.startsWith(scopePrefix),
    );
  }

  async releaseStarted(scopePrefix: string, cutoff: Date): Promise<void> {
    for (const [key, row] of this.rows) {
      if (
        key.startsWith(scopePrefix) &&
        !row.settled &&
        row.startedAt < cutoff
      ) {
        this.rows.delete(key);
      }
    }
  }
}

export class EveryScope {
  #current: string | null;

  constructor(current: string | null = 'event:event_1:subscriber') {
    this.#current = current;
  }

  current(): string | null {
    return this.#current;
  }

  async within<T>(scope: string, work: () => Promise<T>): Promise<T> {
    const outer = this.#current;
    this.#current = scope;

    try {
      return await work();
    } finally {
      this.#current = outer;
    }
  }
}
