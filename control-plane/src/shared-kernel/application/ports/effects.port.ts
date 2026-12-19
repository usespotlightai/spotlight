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

  release(effect: Effect): Promise<void>;

  // Releases each effect that started before the cutoff and whose scope starts with the prefix. Settled effects stay.
  releaseStarted(scopePrefix: string, cutoff: Date): Promise<void>;
}
