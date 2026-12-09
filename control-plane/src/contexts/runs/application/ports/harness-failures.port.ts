export const HARNESS_FAILURES = Symbol('HARNESS_FAILURES');

// What a harness's own words say about why its turn failed.
export interface HarnessFailuresPort {
  // Whether its model provider turned the runner's account away at a usage limit: the account's state, not the run's work (R10-36).
  showsAUsageLimit(message: string): boolean;
}
