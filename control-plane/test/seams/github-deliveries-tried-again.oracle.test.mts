// One delivery that Spotlight tries again, because a task it is for still decides on the turn of its run, or
// because GitHub does not say whether who spoke belongs to the repository. Meanwhile
// GitHub goes on: the base branch passes, or GitHub does not answer.
//
//   checks fail; the review decides, the base runs   // → the task is told, the delivery waits
//   nobody decides, the base passes                  // → the task is not told again
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import {
  byABot,
  closedEvent,
  commentEvent,
  type GitHubSays,
  type Listener,
  MINUTE_MS,
  reviewEvent,
  SpotlightHearing,
  suiteEvent,
  type Told,
  type Webhook,
} from './github-deliveries';
import { noting, saying, seen, sequences } from './histories';

interface Try {
  readonly deciding: readonly Listener[];
  readonly says: GitHubSays;
}

const ACTIVITIES = {
  'checks failed': suiteEvent(1, '2026-12-01T07:20:00Z'),
  commented: commentEvent('created', 'Reads well.'),
  mentioned: commentEvent('created', '@spotlight review this'),
  'changes requested': reviewEvent(
    'submitted',
    'changes_requested',
    '@spotlight handle the empty case',
  ),
  merged: closedEvent(true),
  closed: closedEvent(false),
  'closed by a bot': byABot(closedEvent(false)),
} as const satisfies Record<string, Webhook>;

type Activity = keyof typeof ACTIVITIES;

const NAMES: readonly Activity[] = [
  'checks failed',
  'commented',
  'mentioned',
  'changes requested',
  'merged',
  'closed',
  'closed by a bot',
];

// What each task is told. A reviewer hears only what its line names.
const TELLS: Record<Activity, Record<Listener, readonly Told[]>> = {
  'checks failed': { own: ['checks failed'], review: [] },
  commented: { own: ['commented'], review: [] },
  mentioned: { own: ['mentioned'], review: ['mentioned'] },
  'changes requested': { own: ['changes requested'], review: ['mentioned'] },
  merged: { own: ['merged'], review: ['merged'] },
  closed: { own: ['closed'], review: ['closed'] },
  'closed by a bot': { own: ['closed'], review: ['closed'] },
};

// Words reach an agent, so those of somebody GitHub calls an outsider wait until GitHub says whether they belong.
const WORDS: readonly Activity[] = [
  'commented',
  'mentioned',
  'changes requested',
];

const TRIES: readonly Try[] = (
  [['own'], ['review'], ['own', 'review']] as const
).flatMap((deciding) =>
  (['base runs', 'base passes', 'nothing'] as const).map((says) => ({
    deciding,
    says,
  })),
);

interface History {
  readonly activity: Activity;
  readonly tries: readonly Try[];
}

const once = (kinds: readonly Told[]): Partial<Record<Told, number>> =>
  Object.fromEntries(kinds.map((each) => [each, 1]));

// The task that opened the pull request and its review.
const TASKS = 2;

oracleProperty({
  id: 'github-deliveries-tried-again',
  law: {
    statement:
      'However often Spotlight tries one GitHub delivery again, and whatever GitHub answers each time it asks for more, each task is told what happened once: at the first try at which its run has no turn left to decide on. What somebody said is told only at a try at which GitHub answers whether they belong to the repository; at any other, nobody hears it and the delivery waits. The delivery is done once both tasks are. No other task opens.',
    authority:
      "Happened.occurrence in happenings.contract.ts: 'so that work reacts to it once, however many deliveries bring it'; react-to-happenings.service.spec.ts, 'has no second effect when the same delivery is received again' and 'is held back as a transient failure, so the delivery comes again once the turn is decided'; react-to-happenings.review.spec.ts, 'opens no second review when GitHub answers otherwise about the author as a delivery is tried again'; github-webhooks.service.spec.ts, 'has the webhook retried when GitHub fails for a moment, so that no words of a member are lost' and 'hears a member whose membership the webhook does not show'.",
    limits:
      'Up to three tries before one at which nobody decides. Of what a bot does, only a close without a merge; the rest is of a person who belongs to the repository, though the webhook does not say so. The repository is public, somebody else opened the pull request, and GitHub never refuses to say who belongs. An opening, a label and checks that failed before they started are left out. A turn is decided within three minutes; after that Work no longer waits for it. The commit whose checks fail stays the latest of its branch; github-deliveries-of-replaced-commits has the others.',
  },
  owns: [
    'src/contexts/github/application/services/author-belonging.service.ts#AuthorBelonging.outside',
    'src/contexts/integrations/infrastructure/webhooks/github.webhook-provider.ts#GitHubWebhookProvider.read',
    'src/contexts/integrations/domain/services/pull-request-happenings.ts#PullRequestHappenings',
    'src/contexts/work/application/services/react-to-happenings.service.ts#ReactToHappenings.react',
  ],
  histories: NAMES.flatMap((activity) =>
    sequences(TRIES, 3).map((tries): History => ({ activity, tries })),
  ),
  label: ({ activity, tries }) =>
    [
      activity,
      ...tries.map(
        ({ deciding, says }) => `${deciding.join(' and ')} decides, ${says}`,
      ),
    ].join('; '),
  model: ({ activity, tries }) => {
    const waiting = new Set<Listener>(['own', 'review']);
    const steps = [...tries, { deciding: [], says: 'base passes' }].map(
      ({ deciding, says }) => {
        const heard = says !== 'nothing' || !WORDS.includes(activity);

        for (const each of ['own', 'review'] as const) {
          if (heard && !(deciding as readonly Listener[]).includes(each)) {
            waiting.delete(each);
          }
        }

        return {
          own: once(waiting.has('own') ? [] : TELLS[activity].own),
          review: once(waiting.has('review') ? [] : TELLS[activity].review),
          waits: waiting.size > 0,
        };
      },
    );

    return steps;
  },
  driver: noting(async ({ activity, tries }, observe) => {
    const spotlight = new SpotlightHearing();
    const steps: object[] = [];

    await spotlight.arrive('delivery_1', ACTIVITIES[activity]);

    for (const each of [
      ...tries,
      { deciding: [], says: 'base passes' } as const,
    ]) {
      spotlight.deciding = each.deciding;
      spotlight.says = each.says;
      await spotlight.tryDue();
      steps.push({
        ...spotlight.told,
        waits: spotlight.deliveries.unfinished > 0,
      });
      spotlight.pass(MINUTE_MS);
    }

    observe('steps', steps);
    observe('tasks', spotlight.tasks);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'steps',
      'each task is told once',
      seen(observations, 'steps'),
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
      name: 'the task is told twice',
      law: 'each task is told once',
      history: { enumerated: 0 },
      corrupt: saying('steps', [
        { own: { 'checks failed': 2 }, review: {}, waits: false },
      ]),
    },
    {
      name: 'a second review opens',
      law: 'no other task opens',
      history: { enumerated: 0 },
      corrupt: saying('tasks', 3),
    },
  ],
});
