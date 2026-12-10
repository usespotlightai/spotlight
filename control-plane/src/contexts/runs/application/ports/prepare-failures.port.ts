export const PREPARE_FAILURES = Symbol('PREPARE_FAILURES');

// What a runner's own words say about why it could not prepare a run.
export interface PrepareFailuresPort {
  // Whether GitHub refused or dropped a fetch for a reason that passes, such as a 403, 429, 5xx or network error: the host's state, not the run's setup (R11-P3-1).
  showsAPassingFetchFailure(message: string): boolean;
}
