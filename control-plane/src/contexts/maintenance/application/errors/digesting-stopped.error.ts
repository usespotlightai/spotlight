import type { RunAttempt } from '@maintenance/domain/aggregates/run-digest.aggregate';

/** The store could not be reached while Spotlight digested this attempt, so the page did not go on. */
export class DigestingStoppedError extends Error {
  constructor(
    readonly attempt: RunAttempt,
    readonly cause: unknown,
  ) {
    super('An outage stopped the digests of a page of run attempts');
    this.name = 'DigestingStoppedError';
  }
}
