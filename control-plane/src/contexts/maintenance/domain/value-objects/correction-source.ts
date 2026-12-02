export const CORRECTION_SOURCES = [
  'message',
  'sent-back',
  'held',
  'review-comment',
  'push',
  'revert',
  'agent-review',
] as const;

export type CorrectionSource = (typeof CORRECTION_SOURCES)[number];
