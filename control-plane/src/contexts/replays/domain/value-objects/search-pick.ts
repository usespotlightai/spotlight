import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { CandidateProof } from '@replays/domain/value-objects/candidate-proof';

export const SEARCH_PICK_DECLINES = [
  'no-candidate',
  'no-held-out-gain',
  'not-cheaper',
  'cost-unmeasured',
  'over-regression-limit',
  'likely-overfit',
  'station-gone',
  'pull-request-open',
  'rejected-before',
  'inconclusive',
  'pattern-not-dropped',
  'success-regressed',
  'needs-a-person',
  'pattern-not-proven',
  'catastrophic-loss',
  'control-underpowered',
  'live-changed',
  'superseded',
  'repick-failed',
] as const;

export type SearchPickDecline = (typeof SEARCH_PICK_DECLINES)[number];

export type SearchPick = (
  | {
      readonly outcome: 'picked';
      readonly candidateId: CandidateId;
      // A canary proves it: gate (a) could not be decided and the pattern comes too rarely to wait for new tasks, or gate (b) had too few held-out tasks to tell (R10-31).
      readonly forCanary?: boolean;
      // It goes on only because gate (b) had too few held-out tasks to tell, not because no replay proves its pattern (R10-31).
      readonly controlUntold?: boolean;
    }
  | {
      readonly outcome: 'declined';
      readonly reason: SearchPickDecline;
      // Inconclusive only: the most tasks a candidate was compared with the live config on.
      readonly compared?: number;
      // Needs-a-person only: the best candidate, which passed every other check, for a person to open.
      readonly leftToAPerson?: CandidateId;
    }
) & {
  readonly proofs?: readonly CandidateProof[];
  // When the search made this pick; absent on picks kept before R11-P1-105, whose search's end stands for it.
  readonly decidedAt?: Date;
  // Made again after it waited for another config pull request: its config pull request is to open (R11-P1-105).
  readonly repicked?: boolean;
  // A pick that waits: the tries to make it again that failed, while none has worked since (R11-P1-105).
  readonly repickFailure?: RepickFailure;
};

/**
 * The tries to make a waiting pick again that failed one after the other.
 * A long gap between two of them means nothing was tried, as another config
 * pull request was open: the tries after it count from the start again.
 */
export interface RepickFailure {
  // The first failed try.
  readonly since: Date;
  // The first failed try whose error does not clear by itself; absent while each error cleared by itself.
  readonly lastingSince?: Date;
  // The last failed try.
  readonly last: Date;
}

// A candidate whose config a person closed before, while the live config stays the same, is not handed back to them.
export const declinedWith = (
  reason: SearchPickDecline,
  top: CandidateId,
  rejected: readonly CandidateId[],
): SearchPick =>
  reason === 'needs-a-person' && !rejected.some((each) => each.equals(top))
    ? { outcome: 'declined', reason, leftToAPerson: top }
    : { outcome: 'declined', reason };
