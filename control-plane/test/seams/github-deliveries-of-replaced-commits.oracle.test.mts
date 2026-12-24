// A check suite that fails while its branch may move, tried again while a task still decides on the turn of its run.
//
//   a push replaces the commit, the checks fail     // → nobody is told
//   the checks fail, a forced push brings it back   // → the task is told
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import {
  type BranchHead,
  MINUTE_MS,
  SpotlightHearing,
  suiteEvent,
} from './github-deliveries';
import { noting, saying, seen, sequences } from './histories';

interface Try {
  readonly head: BranchHead;
  readonly deciding: boolean;
}

const HEADS: readonly BranchHead[] = [
  'the commit',
  'a newer commit',
  'gone',
  'unread',
];

const TRIES: readonly Try[] = HEADS.flatMap((head) =>
  [true, false].map((deciding) => ({ head, deciding })),
);

const CONCLUSIONS = ['failure', 'timed_out'] as const;

interface History {
  readonly conclusion: (typeof CONCLUSIONS)[number];
  readonly tries: readonly Try[];
}

const HISTORIES: readonly History[] = CONCLUSIONS.flatMap((conclusion) =>
  sequences(TRIES, 3)
    .filter((tries) => tries.length > 0)
    .map((tries): History => ({ conclusion, tries })),
);

oracleProperty({
  id: 'github-deliveries-of-replaced-commits',
  law: {
    statement:
      'A task is told of failed checks unless, when Spotlight tries the delivery, GitHub says that the branch has another latest commit. Then the delivery is done and nobody is told of it later. When the branch is gone or GitHub does not answer, the task is told. It is told once, at the first try at which its run has no turn left to decide on.',
    authority:
      "github-webhooks.service.spec.ts, 'passes over the checks of a commit that a push replaced, and neither reads their logs nor runs them again', 'passes over them at a later try, once a push came between', 'hears them when GitHub does not say what the latest commit is' and 'hears them when the branch is gone'.",
    limits:
      'One delivery of a suite that names its pull request, its branch and its commit, and up to three tries. What GitHub says of the branch is taken as true, though it can be late just after a push. A push after the task was told takes nothing back.',
  },
  owns: [
    'src/contexts/github/application/services/github-webhooks.service.ts#GitHubWebhooks.activityIn',
    'src/contexts/github/domain/services/pull-request-branch.ts#replacedBy',
  ],
  histories: HISTORIES,
  label: ({ conclusion, tries }) =>
    [
      conclusion,
      ...tries.map(
        ({ head, deciding }) =>
          `${head}${deciding ? ', the task decides' : ''}`,
      ),
    ].join('; '),
  model: ({ tries }) => {
    let told = 0;
    let done = false;

    return tries.map(({ head, deciding }) => {
      if (!done && (head === 'a newer commit' || !deciding)) {
        done = true;
        told = head === 'a newer commit' ? 0 : 1;
      }

      return { told, done };
    });
  },
  driver: noting(async ({ conclusion, tries }, observe) => {
    const spotlight = new SpotlightHearing();
    const steps: object[] = [];

    await spotlight.arrive(
      'delivery_1',
      suiteEvent(1, '2026-12-01T07:20:00Z', conclusion),
    );

    for (const { head, deciding } of tries) {
      spotlight.head = head;
      spotlight.deciding = deciding ? ['own'] : [];
      await spotlight.tryDue();
      steps.push({
        told: spotlight.told.own['checks failed'] ?? 0,
        done: spotlight.deliveries.unfinished === 0,
      });
      spotlight.pass(MINUTE_MS);
    }

    observe('steps', steps);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'steps',
      'only failures of the latest commit are told',
      seen(observations, 'steps'),
      expected,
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
      name: 'a failure of a replaced commit is told',
      law: 'only failures of the latest commit are told',
      history: {
        enumerated: HISTORIES.findIndex(
          ({ tries }) =>
            tries.length === 1 && tries[0]?.head === 'a newer commit',
        ),
      },
      corrupt: saying('steps', [{ told: 1, done: true }]),
    },
  ],
});
