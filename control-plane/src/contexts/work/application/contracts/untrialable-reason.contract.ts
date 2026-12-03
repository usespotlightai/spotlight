const UNTRIALABLE_REASONS = [
  'unknown-run',
  'not-a-task-run',
  'task-gone',
  'still-running',
  'no-starting-point',
  'no-briefing',
  'archive-gone',
  'attachments-gone',
  'answer-gone',
  'asked-a-person',
  'repository-gone',
  'repository-missing',
  'not-at-the-station',
  'candidate-unfit',
  'cannot-start',
] as const;

export type UntrialableReasonCode = (typeof UNTRIALABLE_REASONS)[number];
