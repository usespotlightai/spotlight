// Why a history check cannot check a correction: it has no commit before and after the fix.
// message: a message, a send-back, a hold or a reviewing agent's send-back names no commits.
// revert: a revert names no fixed commit.
// awaiting-agent-push: a review comment pairs the commit it was on with the agent's next push, and the agent did not push yet.
// unknown-reviewed-commit: Spotlight did not record which commit the review comment was on.
export const CORRECTION_UNCHECKABLE_REASONS = [
  'message',
  'revert',
  'awaiting-agent-push',
  'unknown-reviewed-commit',
] as const;

export type CorrectionUncheckable =
  (typeof CORRECTION_UNCHECKABLE_REASONS)[number];
