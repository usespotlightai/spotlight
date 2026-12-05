// 1 judges a run, 2 judges it again to calibrate the judge, 3 and 4 mark the pattern claim of the search it is part of, 5 marks the claims a judge proposal would add.
const JUDGING_ATTEMPTS = [1, 2, 3, 4, 5] as const;

export type JudgingAttempt = (typeof JUDGING_ATTEMPTS)[number];

export const CLAIM_ATTEMPTS = [
  3, 4,
] as const satisfies readonly JudgingAttempt[];

export type ClaimAttempt = (typeof CLAIM_ATTEMPTS)[number];

export const PROPOSAL_ATTEMPT = 5 satisfies JudgingAttempt;

export const isJudgingAttempt = (value: number): value is JudgingAttempt =>
  (JUDGING_ATTEMPTS as readonly number[]).includes(value);

// Which mark of the claim an attempt is, from 0.
export const claimMarkOf = (attempt: ClaimAttempt): number =>
  CLAIM_ATTEMPTS.indexOf(attempt);
