import {
  actsAsRunner,
  type Acting,
  ordering,
  steps,
  type Visit,
  walk,
} from '@runs/domain/aggregates/run-walks.fake-spec';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import fc from 'fast-check';
import { describe, it } from 'vitest';

const RUNS = { numRuns: 2_000 };

const lifecycle = (holds: (visit: Visit) => boolean) =>
  fc.property(ordering, steps, (kind, each) => walk(kind, each).every(holds));

const NEW_ATTEMPT: readonly Acting['kind'][] = [
  'expire-lease',
  'time-out',
  'resume',
];

const sameOutcome = (before: Run, after: Run): boolean =>
  before.outcome === null || after.outcome === null
    ? before.outcome === after.outcome
    : before.outcome.equals(after.outcome);

const heldAlike = (before: Run, after: Run): boolean =>
  before.claimedBy !== null &&
  after.claimedBy !== null &&
  before.claimedBy.equals(after.claimedBy) &&
  before.attempt.equals(after.attempt);

const leaseMovedBack = (before: Run, after: Run): boolean =>
  before.leaseExpiresAt !== null &&
  after.leaseExpiresAt !== null &&
  heldAlike(before, after) &&
  after.leaseExpiresAt.getTime() < before.leaseExpiresAt.getTime();

describe('a run under any order of runner, sweeper and person actions', () => {
  it('holds a lease exactly while it is claimed', () => {
    fc.assert(
      lifecycle(
        ({ after }) =>
          (after.leaseExpiresAt !== null) === (after.state === 'claimed') &&
          (after.state !== 'claimed' || after.claimedBy !== null),
      ),
      RUNS,
    );
  });

  it('has no runner while it is queued or suspended', () => {
    fc.assert(
      lifecycle(
        ({ after }) =>
          (after.state !== 'queued' && after.state !== 'suspended') ||
          after.claimedBy === null,
      ),
      RUNS,
    );
  });

  it('lets only the runner that holds the claim act on it', () => {
    fc.assert(
      lifecycle(
        ({ before, step: each, accepted }) =>
          !actsAsRunner(each) ||
          each.kind === 'claim' ||
          !accepted ||
          (before.state === 'claimed' &&
            before.claimedBy?.value === each.runner),
      ),
      RUNS,
    );
  });

  it('never moves a lease back while the same runner holds the same attempt', () => {
    fc.assert(
      lifecycle(({ before, after }) => !leaseMovedBack(before, after)),
      RUNS,
    );
  });

  it('stays ended once it ends, whatever comes after', () => {
    fc.assert(
      lifecycle(
        ({ before, after }) =>
          !before.hasEnded ||
          (after.state === before.state &&
            sameOutcome(before, after) &&
            after.endedAt?.getTime() === before.endedAt?.getTime() &&
            after.leaseExpiresAt === null),
      ),
      RUNS,
    );
  });

  it('records its end once, and only when it ends', () => {
    fc.assert(
      lifecycle(
        ({ after, endings }) =>
          endings === (after.hasEnded ? 1 : 0) &&
          (!after.hasEnded ||
            (after.outcome !== null && after.endedAt !== null)),
      ),
      RUNS,
    );
  });

  it('never goes back on the queue once a stop is requested', () => {
    fc.assert(
      lifecycle(
        ({ after }) => !after.stopRequested || after.state !== 'queued',
      ),
      RUNS,
    );
  });

  it('loses its lease to the sweeper only once the lease has run out', () => {
    fc.assert(
      lifecycle(
        ({ before, step: each, accepted, now }) =>
          each.kind !== 'expire-lease' ||
          !accepted ||
          (before.leaseExpiresAt !== null &&
            before.leaseExpiresAt.getTime() <= now.getTime()),
      ),
      RUNS,
    );
  });

  it('starts a new attempt only when it loses its lease or resumes a turn', () => {
    fc.assert(
      lifecycle(({ before, after, step: each, accepted }) => {
        const added = after.attempt.number - before.attempt.number;

        return (
          added === 0 ||
          (added === 1 && accepted && NEW_ATTEMPT.includes(each.kind))
        );
      }),
      RUNS,
    );
  });
});
