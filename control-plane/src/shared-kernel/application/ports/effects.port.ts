export const EFFECTS = Symbol('EFFECTS');

export interface Effect {
  readonly scope: string;
  readonly key: string | null;
  readonly request: unknown;
}

export type EffectRecord =
  | { readonly state: 'none' }
  | { readonly state: 'started'; readonly startedAt: Date }
  | {
      readonly state: 'settled';
      readonly result: unknown;
      readonly sameRequest: boolean;
    };

export interface EffectsPort {
  find(effect: Effect): Promise<EffectRecord>;

  // Commits before it returns, whatever transaction the caller is in. 'none' means this caller holds the claim.
  claim(effect: Effect): Promise<EffectRecord>;

  settle(effect: Effect, result: unknown): Promise<void>;

  // With startedAt, only a claim that started by then: one that another caller took since stays.
  release(effect: Effect, startedAt?: Date): Promise<void>;

  // The scopes that start with the prefix and hold an effect, started or settled. Each once.
  scopesUnder(scopePrefix: string): Promise<readonly string[]>;

  // Releases each effect that started before the cutoff and whose scope starts with the prefix. Settled effects stay.
  releaseStarted(scopePrefix: string, cutoff: Date): Promise<void>;
}
