import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { CandidateProof } from '@replays/domain/value-objects/candidate-proof';

export const SEARCH_PICK_DECLINES = [
  'no-candidate',
  'no-held-out-gain',
  'not-cheaper',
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
      // Pull-request-open only: the candidate that passed every check. Spotlight picks again once the open config pull request merges or closes (R11-P1-104).
      readonly waitingCandidate?: CandidateId;
    }
) & { readonly proofs?: readonly CandidateProof[] };

// A candidate whose config a person closed before, while the live config stays the same, is not handed back to them.
export const declinedWith = (
  reason: SearchPickDecline,
  top: CandidateId,
  rejected: readonly CandidateId[],
): SearchPick =>
  reason === 'needs-a-person' && !rejected.some((each) => each.equals(top))
    ? { outcome: 'declined', reason, leftToAPerson: top }
    : { outcome: 'declined', reason };

// Another config pull request is open at the station: the candidate that passed every check waits for it, and is not lost (R11-P1-104).
export const waitingPickOf = (candidateId: CandidateId): SearchPick => ({
  outcome: 'declined',
  reason: 'pull-request-open',
  waitingCandidate: candidateId,
});
