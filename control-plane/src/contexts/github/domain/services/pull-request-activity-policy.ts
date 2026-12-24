export type PullRequestActivityKind =
  | 'opened'
  | 'labelled'
  | 'merged'
  | 'closed-unmerged'
  | 'commented'
  | 'changes-requested'
  | 'checks-failed';

// A bot, Spotlight too, that only comments or asks for changes is not answered, so that no two answer each other without end. A merge or a close happens once, and an opening, a label or failed checks answer nobody's words, so those count from a bot too.
const FROM_ANY_SENDER: readonly PullRequestActivityKind[] = [
  'opened',
  'labelled',
  'merged',
  'closed-unmerged',
  'checks-failed',
];

export const ignoredAsBot = (
  activity: PullRequestActivityKind,
  sentByBot: boolean,
): boolean => sentByBot && !FROM_ANY_SENDER.includes(activity);

// How a check suite ends when its checks failed. The card counts action_required as failing too, but such a suite waits for a person and no change to the code helps it, so the task is not told.
const FAILED_SUITE_CONCLUSIONS = [
  'failure',
  'timed_out',
  'startup_failure',
] as const;

export type FailedSuiteConclusion = (typeof FAILED_SUITE_CONCLUSIONS)[number];

export const failedSuiteConclusionOf = (
  conclusion: string | null,
): FailedSuiteConclusion | null =>
  FAILED_SUITE_CONCLUSIONS.find((each) => each === conclusion) ?? null;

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
