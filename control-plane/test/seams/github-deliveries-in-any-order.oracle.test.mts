// What a pull request's task and its review are told as GitHub's deliveries arrive late, twice and out of order.
//
//   review requests changes, its author edits it  // → told once
//   checks fail, are run again, fail again        // → told twice
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import {
  byABot,
  commentEvent,
  closedEvent,
  type Listener,
  NEVER_STARTED,
  pullRequestEvent,
  reviewEvent,
  SpotlightHearing,
  suiteEvent,
  type Told,
  type Webhook,
} from './github-deliveries';
import { noting, orders, saying, seen, sequences } from './histories';

const LABEL = { name: 'spotlight' };

const WEBHOOKS = {
  'review requests changes': reviewEvent(
    'submitted',
    'changes_requested',
    'Handle the empty case.',
  ),
  'review is edited': reviewEvent(
    'edited',
    'changes_requested',
    'Handle the empty list.',
  ),
  'review is dismissed': reviewEvent('dismissed', 'dismissed', 'Handle it.'),
  comment: commentEvent('created', 'Reads well.'),
  'comment is edited': commentEvent('edited', 'Reads very well.'),
  'checks fail': suiteEvent(1, '2026-12-01T07:20:00Z'),
  'checks fail again': suiteEvent(1, '2026-12-01T07:25:00Z'),
  'other checks fail': suiteEvent(2, '2026-12-01T07:20:00Z'),
  'checks time out': suiteEvent(3, '2026-12-01T07:20:00Z', 'timed_out'),
  'workflow does not start': suiteEvent(
    NEVER_STARTED,
    '2026-12-01T07:20:00Z',
    'startup_failure',
  ),
  'checks wait for a person': suiteEvent(
    5,
    '2026-12-01T07:20:00Z',
    'action_required',
  ),
  'opened with the label': pullRequestEvent('opened', { labels: [LABEL] }),
  'labelled at the opening': pullRequestEvent('labeled', {}, { label: LABEL }),
  closed: closedEvent(false),
  'closed by a bot': byABot(closedEvent(false)),
  merged: closedEvent(true),
  'merged by a bot': byABot(closedEvent(true)),
  'comment of a bot': byABot(commentEvent('created', 'Reads well.')),
  'review of a bot': byABot(
    reviewEvent('submitted', 'changes_requested', 'Handle the empty case.'),
  ),
} as const satisfies Record<string, Webhook>;

type Arrival = keyof typeof WEBHOOKS | 'close is found';

interface Tells {
  // Two arrivals of one thing that happened have one name.
  readonly happened: string;
  readonly to: readonly Listener[];
  readonly told: Told;
}

const TELLS: Partial<Record<Arrival, Tells>> = {
  'review requests changes': {
    happened: 'the review',
    to: ['own'],
    told: 'changes requested',
  },
  comment: { happened: 'the comment', to: ['own'], told: 'commented' },
  'checks fail': {
    happened: 'the first run',
    to: ['own'],
    told: 'checks failed',
  },
  'checks fail again': {
    happened: 'the second run',
    to: ['own'],
    told: 'checks failed',
  },
  'other checks fail': {
    happened: 'the other suite',
    to: ['own'],
    told: 'checks failed',
  },
  'checks time out': {
    happened: 'the suite that timed out',
    to: ['own'],
    told: 'checks failed',
  },
  'workflow does not start': {
    happened: 'the suite that did not start',
    to: ['own'],
    told: 'workflow not started',
  },
  'opened with the label': {
    happened: 'the label',
    to: ['review'],
    told: 'labelled',
  },
  'labelled at the opening': {
    happened: 'the label',
    to: ['review'],
    told: 'labelled',
  },
  closed: { happened: 'the close', to: ['own', 'review'], told: 'closed' },
  'closed by a bot': {
    happened: 'the close',
    to: ['own', 'review'],
    told: 'closed',
  },
  merged: {
    happened: 'the merge',
    to: ['own', 'review'],
    told: 'merged',
  },
  'merged by a bot': {
    happened: 'the merge',
    to: ['own', 'review'],
    told: 'merged',
  },
  'close is found': {
    happened: 'the close',
    to: ['own', 'review'],
    told: 'closed',
  },
};

const WHILE_OPEN: readonly Arrival[] = [
  'review requests changes',
  'review is edited',
  'review is dismissed',
  'comment',
  'comment is edited',
  'checks fail',
  'checks fail again',
  'other checks fail',
  'opened with the label',
  'labelled at the opening',
  'comment of a bot',
  'review of a bot',
  'checks time out',
  'workflow does not start',
  'checks wait for a person',
];

const CLOSES: readonly Arrival[] = [
  'closed',
  'closed by a bot',
  'close is found',
];

const MERGES: readonly Arrival[] = ['merged', 'merged by a bot'];

const HISTORIES: readonly (readonly Arrival[])[] = [
  ...sequences(WHILE_OPEN, 3),
  ...orders(WHILE_OPEN.slice(0, 9)).filter((each) => each.length === 4),
  ...sequences(CLOSES, 4),
  ...sequences(MERGES, 4),
];

// The task that opened the pull request and its review.
const TASKS = 2;

oracleProperty({
  id: 'github-deliveries-in-any-order',
  law: {
    statement:
      'Whatever order GitHub’s deliveries about a pull request arrive in, and however often each does, its task and its review are told each thing that happened once. A review is told when it is submitted and a comment when it is made; an edit or a dismissal tells nothing. Each run of the checks that fails is told, a run again too, also when it times out or GitHub cannot start the workflow; checks that wait for a person are not told. A label the pull request opened with, and a close found by asking GitHub, count as one with their other delivery. A close or a merge is told whoever made it, a bot too, and completes the review. A comment or a review of a bot is not told. No other task opens.',
    authority:
      "github-webhook.parser.spec.ts, 'says nothing of a review requesting changes that is %s'; github.webhook-provider.spec.ts, 'names one close the same, whether its webhook or Spotlight reports it, so work reacts to it once' and 'names one failure of a check suite the same whatever GitHub answers about it, and its next failure apart'; github-webhook.parser.spec.ts, 'hears a pull request that a bot %s, since a close happens once and answers nobody' and 'still ignores a review in which a bot requests changes'; 'reads a check suite that ended in %s as failed, and says how it ended' and 'says nothing of a check suite that ended in %s, which no change to the code helps' (github-webhook.parser.spec.ts); pull-request-happenings.ts: 'so that it asks for one review'.",
    limits:
      'Up to three deliveries, or four different ones without the labelling of a label the pull request opened with, each read before the next arrives. Nothing else arrives with a close or a merge. A run that times out, one that GitHub cannot start, one that waits for a person and the activity of a bot are only in histories of up to three deliveries, or with a close or a merge. No task decides on a turn. The commit whose checks fail stays the latest of its branch; github-deliveries-of-replaced-commits has the others.',
  },
  owns: [
    'src/contexts/github/infrastructure/webhooks/pull-request-activity.translation.ts#pullRequestActivityOf',
    'src/contexts/github/infrastructure/webhooks/github-webhook.parser.ts#GitHubWebhookParser.parse',
    'src/contexts/github/domain/services/pull-request-activity-policy.ts#ignoredAsBot',
    'src/contexts/github/domain/services/pull-request-activity-policy.ts#failedSuiteConclusionOf',
    'src/contexts/integrations/infrastructure/webhooks/github.webhook-provider.ts#GitHubWebhookProvider.reconciledClose',
    'src/contexts/integrations/domain/services/pull-request-happenings.ts#closeOccurrenceOf',
    'src/contexts/integrations/domain/services/pull-request-happenings.ts#failedSuiteOccurrenceOf',
  ],
  histories: HISTORIES,
  label: (arrivals) => arrivals.join('; ') || 'nothing',
  resolve: (arrivals) => arrivals,
  model: (arrivals) => {
    const told: Record<Listener, Partial<Record<Told, number>>> = {
      own: {},
      review: {},
    };
    const heard = new Set<string>();

    for (const arrival of arrivals) {
      const tells = TELLS[arrival];

      if (tells && !heard.has(tells.happened)) {
        heard.add(tells.happened);
        for (const each of tells.to) {
          told[each][tells.told] = (told[each][tells.told] ?? 0) + 1;
        }
      }
    }

    return {
      told,
      reviewCompleted: heard.has('the close') || heard.has('the merge'),
    };
  },
  driver: noting(async (arrivals, observe) => {
    const spotlight = new SpotlightHearing();

    for (const each of arrivals) {
      if (each === 'close is found') {
        await spotlight.findClosed();
      } else {
        await spotlight.arrive(each.split(' ').join('-'), WEBHOOKS[each]);
        await spotlight.tryDue();
      }
    }

    observe('told', {
      told: spotlight.told,
      reviewCompleted: spotlight.reviewCompleted,
    });
    observe('tasks', spotlight.tasks);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'told',
      'each thing is told once',
      seen(observations, 'told'),
      expected,
    ) ??
    differs(
      'tasks',
      'no other task opens',
      seen(observations, 'tasks'),
      TASKS,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'something is told that never happened',
      law: 'each thing is told once',
      history: { enumerated: 0 },
      corrupt: saying('told', {
        told: { own: { commented: 1 }, review: {} },
        reviewCompleted: false,
      }),
    },
    {
      name: 'a workflow that did not start is told as failed checks without a reason',
      law: 'each thing is told once',
      history: {
        enumerated: HISTORIES.findIndex(
          (each) => each.length === 1 && each[0] === 'workflow does not start',
        ),
      },
      corrupt: saying('told', {
        told: { own: { 'checks failed': 1 }, review: {} },
        reviewCompleted: false,
      }),
    },
    {
      name: 'the close of a bot is not told',
      law: 'each thing is told once',
      history: {
        enumerated: HISTORIES.findIndex(
          (each) => each.length === 1 && each[0] === 'closed by a bot',
        ),
      },
      corrupt: saying('told', {
        told: { own: {}, review: {} },
        reviewCompleted: false,
      }),
    },
    {
      name: 'a second review opens',
      law: 'no other task opens',
      history: { enumerated: 0 },
      corrupt: saying('tasks', 3),
    },
  ],
});
