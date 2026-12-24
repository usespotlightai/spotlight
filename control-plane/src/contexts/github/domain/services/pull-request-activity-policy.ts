export type PullRequestActivityKind =
  | 'opened'
  | 'labelled'
  | 'merged'
  | 'closed-unmerged'
  | 'commented'
  | 'changes-requested'
  | 'checks-failed';

// A bot, Spotlight too, that only comments or asks for changes is not answered, so that no two answer each other without end. What happens once starts no such loop.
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

const LABELLED_WITH_OPENING_MS = 60_000;

// GitHub reports a label set as a pull request opens twice: in the opening, and as a labelling of its own just after it.
export const labelledWithOpening = (
  openedAt: Date | null,
  labelledAt: Date | null,
): boolean =>
  openedAt !== null &&
  labelledAt !== null &&
  labelledAt.getTime() - openedAt.getTime() <= LABELLED_WITH_OPENING_MS;
