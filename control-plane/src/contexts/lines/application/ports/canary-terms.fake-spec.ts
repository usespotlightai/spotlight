import type { CanaryTermsPort } from '@lines/application/ports/canary-terms.port';
import type { CanaryTerms } from '@lines/domain/value-objects/canary-policy.vo';

// Terms shaped as replays publishes them, for specs of lines that cannot reach replays.
export const CANARY_TERMS_FOR_SPECS: CanaryTerms = {
  passes: ['suggest', 'merge'],
  share: { least: 0.2, most: 0.5 },
};

export const canaryTermsFor = (
  terms: CanaryTerms = CANARY_TERMS_FOR_SPECS,
): CanaryTermsPort => ({ terms: () => terms });
