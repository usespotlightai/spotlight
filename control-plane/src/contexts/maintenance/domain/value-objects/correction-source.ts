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

// Who makes a correction: a person, or an agent such as the line's own review station. A person's is the stronger signal.
export type CorrectionMaker = 'person' | 'agent';

export const makerOf = (source: CorrectionSource): CorrectionMaker =>
  source === 'agent-review' ? 'agent' : 'person';

// The key of the correction a GitHub review's body records on its task.
export const reviewKeyOf = (reviewId: number): string => `review:${reviewId}`;

// Whether GitHub stamped when it was made, as a review's submission: a send-back, a hold or an agent's review takes Spotlight's clock, which need not agree with GitHub's.
export const stampedByGitHub = (source: CorrectionSource): boolean =>
  source === 'review-comment';
