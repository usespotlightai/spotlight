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

const COMMENT_ACTIVITIES: readonly PullRequestActivityKind[] = [
  'commented',
  'changes-requested',
];

export interface Commenter {
  readonly login: string | null;
  readonly repositoryIsPrivate: boolean;
}

// Anyone can comment on a public repository, and the words reach an agent. Who opened the pull request may comment on it.
export const requiresMembership = (
  activity: PullRequestActivityKind,
  commenter: Commenter,
  author: string | null,
): boolean =>
  COMMENT_ACTIVITIES.includes(activity) &&
  !commenter.repositoryIsPrivate &&
  (commenter.login === null ||
    commenter.login.toLowerCase() !== author?.toLowerCase());
