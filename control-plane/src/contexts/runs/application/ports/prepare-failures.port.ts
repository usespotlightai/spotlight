export const PREPARE_FAILURES = Symbol('PREPARE_FAILURES');

// What a runner's own words say about why it could not prepare a run.
export interface PrepareFailuresPort {
  // Whether a fetch or clone failed for a reason that passes, such as a 403, 429, 5xx, a network error or a clone that came out incomplete: the host's state, not the run's setup (R11-P3-1, R11-P3-63).
  showsAPassingFetchFailure(message: string): boolean;
}
