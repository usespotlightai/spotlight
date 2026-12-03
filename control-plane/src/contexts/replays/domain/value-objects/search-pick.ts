import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';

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
] as const;

export type SearchPickDecline = (typeof SEARCH_PICK_DECLINES)[number];

export type SearchPick =
  | { readonly outcome: 'picked'; readonly candidateId: CandidateId }
  | {
      readonly outcome: 'declined';
      readonly reason: SearchPickDecline;
      // Inconclusive only: the most tasks a candidate was compared with the live config on.
      readonly compared?: number;
    };
