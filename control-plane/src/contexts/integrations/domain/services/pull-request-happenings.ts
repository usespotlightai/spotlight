import { UnplaceableHappeningError } from '@integrations/domain/exceptions/unplaceable-happening.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';

const REVIEW_TRIGGERS = ['opened', 'mentioned', 'labelled'] as const;

export type ReviewTrigger = (typeof REVIEW_TRIGGERS)[number];

type ActivityKind =
  | 'opened'
  | 'labelled'
  | 'merged'
  | 'commented'
  | 'changes-requested'
  | 'checks-failed'
  | 'closed-unmerged'
  | 'conflicted';

export type ReportedActivity = Exclude<ActivityKind, 'opened' | 'labelled'>;

export interface PullRequestActivityFacts {
  readonly activity: ActivityKind;
  readonly pullRequest: PullRequestUrl | null;
  readonly branch: string | null;
  readonly labelled: boolean;
  readonly openingLabel: string | null;
  readonly described: boolean;
  readonly body: string | null;
  readonly comment: string | null;
}

export type PullRequestHappening =
  | {
      readonly kind: 'activity';
      readonly activity: ReportedActivity;
      readonly to: 'its-task' | 'its-review';
      readonly branch: string | null;
      readonly pullRequest: PullRequestUrl | null;
      readonly statesVerdict: boolean;
    }
  | {
      readonly kind: 'review-request';
      readonly trigger: ReviewTrigger;
      readonly pullRequest: PullRequestUrl;
      readonly carriesComment: boolean;
      readonly description: string;
      readonly occurrence: string | null;
    };

const MENTION = '@';

const unplaceable = (activity: ActivityKind): never => {
  throw new UnplaceableHappeningError(`GitHub ${activity} delivery`);
};

const describedFor = (pullRequest: PullRequestUrl, body: string | null) =>
  [`Review ${pullRequest.value}`, body ?? ''].filter(Boolean).join('\n\n');

// One label that a pull request opened with, whether its opening or GitHub's labelling brings it, so that it asks for one review.
const openingLabelOccurrenceOf = (
  pullRequest: PullRequestUrl,
  label: string,
): string =>
  `pull-request-opening-label\n${pullRequest.value}\n${label.toLowerCase()}`;

const reviewRequest = (
  facts: PullRequestActivityFacts,
  trigger: ReviewTrigger,
): PullRequestHappening[] =>
  facts.pullRequest && facts.described
    ? [
        {
          kind: 'review-request',
          trigger,
          pullRequest: facts.pullRequest,
          carriesComment: trigger === 'mentioned',
          description: describedFor(facts.pullRequest, facts.body),
          occurrence:
            trigger === 'labelled' && nonEmpty(facts.openingLabel)
              ? openingLabelOccurrenceOf(facts.pullRequest, facts.openingLabel)
              : null,
        },
      ]
    : [];

const statesVerdict = (activity: ReportedActivity): boolean =>
  activity === 'changes-requested';

const mentions = (facts: PullRequestActivityFacts): boolean =>
  (facts.activity === 'commented' || facts.activity === 'changes-requested') &&
  (facts.comment?.includes(MENTION) ?? false);

// One close of a pull request, as raised to one target, whichever delivery or reconciled close brings it, so that work reacts to it once.
export const closeOccurrenceOf = (
  pullRequest: string,
  closedAt: Date | null,
  to: 'its-task' | 'its-review',
): string | null =>
  closedAt
    ? `pull-request-close\n${pullRequest}\n${closedAt.toISOString()}\n${to}`
    : null;

// One failed completion of a check suite, as raised to one target. GitHub is asked again what failed at each try of a delivery and can answer differently, so the message cannot name it.
export const failedSuiteOccurrenceOf = (
  suite: { readonly id: number; readonly completedAt: Date | null },
  to: 'its-task' | 'its-review',
): string | null =>
  suite.completedAt
    ? `check-suite-failure\n${suite.id}\n${suite.completedAt.toISOString()}\n${to}`
    : null;

export const PullRequestHappenings = {
  of(facts: PullRequestActivityFacts): readonly PullRequestHappening[] {
    const { activity } = facts;

    if (activity === 'opened') {
      return facts.pullRequest
        ? reviewRequest(facts, 'opened')
        : unplaceable(activity);
    }

    if (activity === 'labelled') {
      return facts.labelled ? reviewRequest(facts, 'labelled') : [];
    }

    if (!nonEmpty(facts.branch) && !facts.pullRequest) {
      unplaceable(activity);
    }

    return [
      {
        kind: 'activity',
        activity,
        to: 'its-task',
        branch: facts.branch,
        pullRequest: facts.pullRequest,
        statesVerdict: statesVerdict(activity),
      },
      ...(facts.pullRequest
        ? [
            {
              kind: 'activity' as const,
              activity,
              to: 'its-review' as const,
              branch: null,
              pullRequest: facts.pullRequest,
              statesVerdict: statesVerdict(activity),
            },
          ]
        : []),
      ...(mentions(facts) ? reviewRequest(facts, 'mentioned') : []),
    ];
  },
};
