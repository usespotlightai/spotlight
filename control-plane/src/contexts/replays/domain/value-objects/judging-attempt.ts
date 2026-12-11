// 1 judges a run, 2 judges it again to calibrate the judge, 3 and 4 mark the pattern claim of the search it is part of, 5 and 6 mark the claims a judge proposal would add or rewrite, 7 judges the work a first run people sent back submitted, for a calibration.
const JUDGING_ATTEMPTS = [1, 2, 3, 4, 5, 6, 7] as const;

export type JudgingAttempt = (typeof JUDGING_ATTEMPTS)[number];

export const CLAIM_ATTEMPTS = [
  3, 4,
] as const satisfies readonly JudgingAttempt[];

export type ClaimAttempt = (typeof CLAIM_ATTEMPTS)[number];

export const PROPOSAL_ATTEMPT = 5 satisfies JudgingAttempt;

// A judge proposal marks the runs a second time only to read how often its rewritten claims agree with themselves.
export const PROPOSAL_ATTEMPTS = [
  PROPOSAL_ATTEMPT,
  6,
] as const satisfies readonly JudgingAttempt[];

export type ProposalAttempt = (typeof PROPOSAL_ATTEMPTS)[number];

// A calibration judges the work people sent back as they received it, not a replay of it (R11-P3-18).
export const OWN_WORK_ATTEMPT = 7 satisfies JudgingAttempt;

export const isJudgingAttempt = (value: number): value is JudgingAttempt =>
  (JUDGING_ATTEMPTS as readonly number[]).includes(value);

export const isProposalAttempt = (value: number): value is ProposalAttempt =>
  (PROPOSAL_ATTEMPTS as readonly number[]).includes(value);

// Which mark of the claim an attempt is, from 0.
export const claimMarkOf = (attempt: ClaimAttempt): number =>
  CLAIM_ATTEMPTS.indexOf(attempt);

// Which mark of a judge proposal an attempt is, from 0.
export const proposalMarkOf = (attempt: ProposalAttempt): ProposalMarkIndex =>
  attempt === PROPOSAL_ATTEMPT ? 0 : 1;

export type ProposalMarkIndex = 0 | 1;
