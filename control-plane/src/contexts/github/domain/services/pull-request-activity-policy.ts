export type PullRequestActivityKind =
  | 'opened'
  | 'labelled'
  | 'merged'
  | 'closed-unmerged'
  | 'commented'
  | 'changes-requested'
  | 'checks-failed';

const FROM_ANY_SENDER: readonly PullRequestActivityKind[] = [
  'opened',
  'labelled',
  'checks-failed',
];

export const ignoredAsBot = (
  activity: PullRequestActivityKind,
  sentByBot: boolean,
): boolean => sentByBot && !FROM_ANY_SENDER.includes(activity);

const LABELLED_WITH_OPENING_MS = 60_000;

// GitHub reports a label set as a pull request opens twice: in the opening, and as a labelling of its own just after it.
export const labelledWithOpening = (
  openedAt: Date | null,
  labelledAt: Date | null,
): boolean =>
  openedAt !== null &&
  labelledAt !== null &&
  labelledAt.getTime() - openedAt.getTime() <= LABELLED_WITH_OPENING_MS;

const SPOKEN: readonly PullRequestActivityKind[] = [
  'commented',
  'changes-requested',
];

// Anyone can comment on a public repository, and the words reach an agent. Who opened the pull request may speak on it.
export const heardOnlyFromMembers = (
  activity: PullRequestActivityKind,
  speaker: string | null,
  author: string | null,
): boolean =>
  SPOKEN.includes(activity) &&
  (speaker === null || speaker.toLowerCase() !== author?.toLowerCase());
