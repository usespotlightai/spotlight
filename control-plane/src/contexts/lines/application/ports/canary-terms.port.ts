import type { CanaryTerms } from '@lines/domain/value-objects/canary-policy.vo';

export type { CanaryTerms };

export const CANARY_TERMS = Symbol('LINES_CANARY_TERMS');

// The passes and share range a canary takes, as replays, which runs canaries, publishes them.
export interface CanaryTermsPort {
  terms(): CanaryTerms;
}
