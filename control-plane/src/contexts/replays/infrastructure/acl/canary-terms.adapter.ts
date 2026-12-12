import type {
  CanaryTerms,
  CanaryTermsPort,
} from '@lines/application/ports/canary-terms.port';
import {
  CANARY_PASSES,
  CANARY_SHARE_RANGE,
} from '@replays/domain/value-objects/canary-state';

// Publishes the passes and share range a canary takes, so lines checks a written canary against replays' own.
export class ReplaysCanaryTerms implements CanaryTermsPort {
  terms(): CanaryTerms {
    return { passes: CANARY_PASSES, share: CANARY_SHARE_RANGE };
  }
}
