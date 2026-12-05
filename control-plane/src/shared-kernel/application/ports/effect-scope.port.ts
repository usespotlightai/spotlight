export const EFFECT_SCOPE = Symbol('EFFECT_SCOPE');

export interface EffectScopePort {
  current(): string | null;

  within<T>(scope: string, work: () => Promise<T>): Promise<T>;
}
