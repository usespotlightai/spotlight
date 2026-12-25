export const HARNESS_FAILURES = Symbol('HARNESS_FAILURES');

// What a harness's own words say about why its turn failed.
export interface HarnessFailuresPort {
  // Whether its model provider turned the runner's account away at a usage limit: the account's state, not the run's work (R10-36).
  showsAUsageLimit(message: string): boolean;

  // Whether its model provider rejected the runner's credential, such as a 401 for an invalid or expired token: the runner's setup, not the run's work (R11-P3-14).
  showsARejectedCredential(message: string): boolean;

  // Whether egress turned the sandbox away, as it does once it may not serve the runner any more: the harness never reached its model provider.
  showsARefusalByEgress(message: string): boolean;

  // When the provider says that usage limit resets, if it says, as the first such time after now (R11-P3-4).
  usageLimitResetIn(message: string, now: Date): Date | null;
}
