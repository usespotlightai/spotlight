// What a pull request looks like in Spotlight once GitHub's webhooks are in, whatever order they came in.
// It owns how the GitHub context applies closes, merges, reopens, pushes and completed check suites, and
// what it tells tasks of them.
//
//   receive(opened, closed at 1, reopened at 2)          // → open, task told open
//   receive(opened, reopened at 2, closed at 1)          // → open, task told open
//   receive(opened, closed at 1, merged at 3)            // → merged, task told merged
//   receive(opened, push B at 2, push A at 1)            // → latest commit B
//   receive(opened, checks of B at 2, push B at 1)       // → checks of B kept
//
// GitHub sends each webhook on its own and sends a failed one again later, so an older one can come last.
// Every payload says when GitHub made it, and that time, not the arrival, says which is newest.
//
// Laws 1 to 6 are below, one property each. The first five were approved together:
// Decision by leon-liang (GitHub leon-liang), 2026-12-22. The sixth is what the aggregate already says of itself.
//
// How the oracle knows: a history is a walk GitHub can take, plus how late each webhook arrives and which
// are lost. The model folds the walk in GitHub's order and never looks at the arrivals, except that a check
// suite that arrives before Spotlight knows the pull request is not owed. The driver sends the payloads
// through the real parser, dispatch, sync and stored form of the checks.
//
// Limits: checks that arrive before the pull request is known; checks that complete while it is closed; a
// close and a reopen in one second; a push back to an earlier commit; the same webhook
// twice; a merge whose commit GitHub does not name yet; reviews, comments and drafts; the database itself.
import {
  differs,
  type GeneratedHistories,
  oracleProperty,
  pass,
  type Verdict,
} from '@tanstack/oracles';
import fc from 'fast-check';

import { saying, seen } from './histories';
import {
  commit,
  type Happened,
  type Kind,
  SpotlightInMemory,
  type State,
  type Suite,
} from './pull-request-webhooks';

// ---- GitHub's histories ----

const ACTIONS = [
  'close or reopen',
  'merge',
  'push',
  'edit',
  'checks',
  'checks again',
  'checks of the commit before',
] as const;

interface Step {
  readonly action: (typeof ACTIONS)[number];
  // How many later webhooks may overtake this one.
  readonly late: number;
  // Never delivered. Only a close, merge or reopen that a later webhook follows can be lost.
  readonly lost: boolean;
  // In the same second as the step before.
  readonly soon: boolean;
}

interface History {
  // It closed so long ago that Spotlight forgot it, and GitHub's walk starts with its reopen. Its task still has it as closed.
  readonly forgotten: boolean;
  readonly openedLate: number;
  readonly steps: readonly Step[];
}

interface Plan {
  readonly forgotten: boolean;
  readonly walk: readonly Happened[];
  readonly arrivals: readonly Happened[];
  readonly lost: readonly Happened[];
}

const SETTLING: readonly Kind[] = ['closed', 'merged', 'reopened'];

// A step GitHub would not allow, such as a push to a closed pull request, does not happen.
const resolve = ({ forgotten, openedLate, steps }: History): Plan => {
  const walk: Happened[] = [
    {
      kind: forgotten ? 'reopened' : 'opened',
      at: 0,
      state: 'open',
      closedAt: null,
      head: commit(1),
      suite: null,
    },
  ];
  const lateness = [openedLate];
  const maybeLost = [false];
  const suites: Suite[] = [];

  for (const step of steps) {
    const happened = nextOf(step, walk[walk.length - 1], walk, suites);

    if (happened) {
      walk.push(happened);
      lateness.push(step.late);
      maybeLost.push(step.lost && SETTLING.includes(happened.kind));

      if (happened.suite) {
        suites.push(happened.suite);
      }
    }
  }

  const lost = walk.filter(
    (_, index) =>
      maybeLost[index] &&
      walk.some(
        (later, at) => at > index && later.kind !== 'checks' && !maybeLost[at],
      ),
  );
  const arrivals = walk
    .map((happened, index) => ({
      happened,
      due: index + (lateness[index] ?? 0),
    }))
    .filter(({ happened }) => !lost.includes(happened))
    .sort((one, other) => one.due - other.due)
    .map(({ happened }) => happened);

  return { forgotten, walk, arrivals, lost };
};

const nextOf = (
  step: Step,
  last: Happened,
  walk: readonly Happened[],
  suites: readonly Suite[],
): Happened | null => {
  const kind = kindOf(step, last);

  if (!kind) {
    return null;
  }

  const inThisSecond = walk.filter((each) => each.at === last.at);
  const undecided =
    SETTLING.includes(kind) &&
    inThisSecond.some((each) => SETTLING.includes(each.kind));
  const at = step.soon && !undecided ? last.at : last.at + 1;

  if (kind === 'checks') {
    const suite = suiteOf(step, last, walk, suites, at);

    return suite ? { ...last, kind, at, suite } : null;
  }

  const state: State =
    kind === 'closed' || kind === 'merged'
      ? kind
      : kind === 'reopened'
        ? 'open'
        : last.state;

  return {
    kind,
    at,
    state,
    closedAt: state === 'open' ? null : kind === 'edit' ? last.closedAt : at,
    head: kind === 'push' ? commit(walk.length + 1) : last.head,
    suite: null,
  };
};

const kindOf = ({ action }: Step, { state }: Happened): Kind | null => {
  if (action === 'edit') {
    return 'edit';
  }

  if (action === 'close or reopen') {
    return state === 'merged' ? null : state === 'open' ? 'closed' : 'reopened';
  }

  if (state !== 'open') {
    return null;
  }

  return action === 'merge' ? 'merged' : action === 'push' ? 'push' : 'checks';
};

const suiteOf = (
  { action }: Step,
  { head }: Happened,
  walk: readonly Happened[],
  suites: readonly Suite[],
  at: number,
): Suite | null => {
  if (action === 'checks again') {
    const before = suites.filter((each) => each.head === head).pop();

    return before && before.at < at
      ? { ...before, conclusion: 'success', at }
      : null;
  }

  const on =
    action === 'checks'
      ? head
      : walk.filter((each) => each.head !== head).pop()?.head;

  return on === undefined
    ? null
    : { id: 100 + walk.length, head: on, conclusion: 'failure', at };
};

// ---- The model: GitHub's own order, never the arrivals ----

interface Expected {
  readonly state: State;
  readonly closedAt: number | null;
  readonly head: string;
  readonly pushed: boolean;
  readonly suites: readonly Suite[];
}

// GitHub's times cannot order two pushes in one second, so the one that arrives last counts as the newest.
const newestPushOf = ({ arrivals }: Plan): Happened | undefined =>
  arrivals
    .filter((each) => each.kind === 'push')
    .reduce<Happened | undefined>(
      (newest, each) => (newest && newest.at > each.at ? newest : each),
      undefined,
    );

const model = (plan: Plan): Expected => {
  const { walk, arrivals } = plan;
  const last = walk[walk.length - 1];
  const push = newestPushOf(plan);
  const head = push?.head ?? last.head;

  const known = arrivals.findIndex((each) => each.kind !== 'checks');
  const owed = new Map<number, Suite>();

  for (const { suite, ...each } of walk) {
    const arrived = arrivals.findIndex(
      (one) => one.at === each.at && one.suite === suite,
    );

    // The newest completion of a suite is the one that counts.
    if (suite?.head === head && arrived > known) {
      owed.set(suite.id, suite);
    }
  }

  return {
    state: last.state,
    closedAt: last.closedAt,
    head,
    pushed: push !== undefined,
    suites: [...owed.values()].sort((one, other) => one.id - other.id),
  };
};

// The orders that the laws are about. Read from the plan alone.
const STATES = [
  'a close arrives after the reopen that followed it',
  'a reopen arrives after the close or merge that followed it',
  'a reopen before a merge is lost',
  'a reopen is lost and the pull request stays open',
  'a close is first seen in a later webhook',
  'a push arrives after a newer push',
  'checks arrive before the push of their commit',
  'checks arrive before the reopen they followed',
  'checks of two commits wait for their pushes',
  'a close arrives before any other webhook',
  'two pushes in one second',
  'an edit and a reopen in one second',
  'a forgotten pull request reopens',
  'a forgotten pull request is first seen after its reopen',
] as const;

const reached = ({ forgotten, walk, arrivals, lost }: Plan): string[] => {
  const overtaken = (
    first: (each: Happened) => boolean,
    then: (each: Happened, before: Happened) => boolean,
  ): boolean =>
    walk.some(
      (one, index) =>
        first(one) &&
        walk.some(
          (other, at) =>
            at > index &&
            then(other, one) &&
            arrivals.includes(one) &&
            arrivals.includes(other) &&
            arrivals.indexOf(one) > arrivals.indexOf(other),
        ),
    );
  const is =
    (...kinds: readonly Kind[]) =>
    ({ kind }: Happened): boolean =>
      kinds.includes(kind);
  const last = walk[walk.length - 1];
  const first = arrivals.find((each) => each.kind !== 'checks');
  const waiting = walk.filter(
    (push) =>
      push.kind === 'push' &&
      arrivals.some(
        ({ suite }, index) =>
          suite !== null &&
          suite.head === push.head &&
          index < arrivals.indexOf(push),
      ),
  );
  const lostReopen = lost.some(is('reopened'));
  const entered: Record<(typeof STATES)[number], boolean> = {
    'a close arrives after the reopen that followed it': overtaken(
      is('closed'),
      is('reopened'),
    ),
    'a reopen arrives after the close or merge that followed it': overtaken(
      is('reopened'),
      is('closed', 'merged'),
    ),
    'a reopen before a merge is lost': lostReopen && last.state === 'merged',
    'a reopen is lost and the pull request stays open':
      lostReopen && last.state === 'open',
    'a close is first seen in a later webhook':
      first?.kind === 'edit' && first.state !== 'open',
    'a push arrives after a newer push': overtaken(is('push'), is('push')),
    'checks arrive before the push of their commit': overtaken(
      is('push'),
      (each, push) => each.suite !== null && each.suite.head === push.head,
    ),
    'checks arrive before the reopen they followed': overtaken(
      is('reopened'),
      is('checks'),
    ),
    'checks of two commits wait for their pushes': waiting.length > 1,
    'a close arrives before any other webhook': first?.kind === 'closed',
    'two pushes in one second': walk.some(
      (one, index) =>
        one.kind === 'push' &&
        walk.some(
          (other, at) =>
            at > index && other.kind === 'push' && other.at === one.at,
        ),
    ),
    'an edit and a reopen in one second': walk.some(
      ({ kind, at }) =>
        kind === 'reopened' &&
        walk.some((other) => other.kind === 'edit' && other.at === at),
    ),
    'a forgotten pull request reopens': forgotten && first?.kind === 'reopened',
    'a forgotten pull request is first seen after its reopen':
      forgotten && first?.kind === 'edit',
  };

  return STATES.filter((state) => entered[state]);
};

const step = (
  action: Step['action'],
  over: Partial<Omit<Step, 'action'>> = {},
): Step => ({ action, late: 0, lost: false, soon: false, ...over });

// The generated edits go last: they show the pull request as it stands, and change nothing else.
const then =
  (openedLate: number, ...steps: readonly Step[]) =>
  (generated: History): History => ({
    forgotten: false,
    openedLate,
    steps: [
      ...steps,
      ...generated.steps
        .slice(0, 2)
        .filter((each) => each.action === 'edit')
        .map(() => step('edit')),
    ],
  });

const forgotten =
  (openedLate: number, ...steps: readonly Step[]) =>
  (generated: History): History => ({
    ...then(openedLate, ...steps)(generated),
    forgotten: true,
  });

const TOGGLE = 'close or reopen';

const histories: GeneratedHistories<History> = {
  arbitrary: fc.record({
    forgotten: fc.boolean(),
    openedLate: fc.nat({ max: 6 }),
    steps: fc.array(
      fc.record({
        action: fc.constantFrom(...ACTIONS),
        late: fc.nat({ max: 6 }),
        lost: fc.boolean(),
        soon: fc.boolean(),
      }),
      { maxLength: 10 },
    ),
  }),
  states: STATES,
  runs: 100,
  fixedSeeds: [20261222],
  constructed: [
    {
      name: 'a close overtaken by its reopen',
      enters: ['a close arrives after the reopen that followed it'],
      build: then(0, step(TOGGLE, { late: 3 }), step(TOGGLE)),
    },
    {
      name: 'a reopen overtaken by a second close',
      enters: ['a reopen arrives after the close or merge that followed it'],
      build: then(0, step(TOGGLE), step(TOGGLE, { late: 3 }), step(TOGGLE)),
    },
    {
      name: 'a reopen overtaken by a merge',
      enters: ['a reopen arrives after the close or merge that followed it'],
      build: then(0, step(TOGGLE), step(TOGGLE, { late: 3 }), step('merge')),
    },
    {
      name: 'a merge after a lost reopen',
      enters: ['a reopen before a merge is lost'],
      build: then(0, step(TOGGLE), step(TOGGLE, { lost: true }), step('merge')),
    },
    {
      name: 'an edit after a lost reopen',
      enters: ['a reopen is lost and the pull request stays open'],
      build: then(0, step(TOGGLE), step(TOGGLE, { lost: true }), step('edit')),
    },
    {
      name: 'an edit of a closed pull request arrives first',
      enters: ['a close is first seen in a later webhook'],
      build: then(6, step(TOGGLE, { late: 4 }), step('edit')),
    },
    {
      name: 'a push overtaken by a newer push',
      enters: ['a push arrives after a newer push'],
      build: then(0, step('push', { late: 3 }), step('push')),
    },
    {
      name: 'checks that overtake the push of their commit',
      enters: ['checks arrive before the push of their commit'],
      build: then(0, step('push', { late: 3 }), step('checks')),
    },
    {
      name: 'checks that overtake two pushes',
      enters: [
        'a push arrives after a newer push',
        'checks arrive before the push of their commit',
      ],
      build: then(
        0,
        step('push', { late: 5 }),
        step('push', { late: 3 }),
        step('checks'),
      ),
    },
    {
      name: 'checks that wait through an older push',
      enters: ['checks arrive before the push of their commit'],
      build: then(
        0,
        step('push', { late: 2 }),
        step('push', { late: 3 }),
        step('checks'),
      ),
    },
    {
      name: 'checks of two commits, each reported twice, before their pushes',
      enters: ['checks of two commits wait for their pushes'],
      build: then(
        0,
        step('push'),
        step('push', { late: 6 }),
        step('checks'),
        step('checks again'),
        step('push', { late: 5 }),
        step('checks'),
        step('checks'),
        step('checks again'),
      ),
    },
    {
      name: 'checks of the first commit, then of a commit not yet pushed',
      enters: ['checks arrive before the push of their commit'],
      build: then(0, step('checks'), step('push', { late: 3 }), step('checks')),
    },
    {
      name: 'a close that overtakes the opening',
      enters: ['a close arrives before any other webhook'],
      build: then(3, step(TOGGLE)),
    },
    {
      name: 'two pushes in one second, in order',
      enters: ['two pushes in one second'],
      build: then(0, step('push'), step('push', { soon: true })),
    },
    {
      name: 'an edit, then a reopen, in one second',
      enters: ['an edit and a reopen in one second'],
      build: then(0, step(TOGGLE), step('edit'), step(TOGGLE, { soon: true })),
    },
    {
      name: 'an edit in the second of an edit before a lost reopen',
      enters: ['a reopen is lost and the pull request stays open'],
      build: then(
        0,
        step(TOGGLE),
        step('edit'),
        step(TOGGLE, { soon: true, lost: true }),
        step('edit', { soon: true }),
      ),
    },
    {
      name: 'an edit that arrives after a reopen in its second',
      enters: ['an edit and a reopen in one second'],
      build: then(
        0,
        step(TOGGLE),
        step('edit', { late: 3 }),
        step(TOGGLE, { soon: true }),
      ),
    },
    {
      name: 'a forgotten pull request that reopens',
      enters: ['a forgotten pull request reopens'],
      build: forgotten(0),
    },
    {
      name: 'an edit that overtakes the reopen of a forgotten pull request',
      enters: ['a forgotten pull request is first seen after its reopen'],
      build: forgotten(4, step('edit')),
    },
    {
      name: 'checks that overtake a reopen',
      enters: ['checks arrive before the reopen they followed'],
      build: then(0, step(TOGGLE), step(TOGGLE, { late: 3 }), step('checks')),
    },
  ],
};

// ---- The driver: real payloads through the real webhook path ----

const CLOSES: readonly Kind[] = ['closed', 'merged'];

// The different marks on the closes announced during such webhooks.
const marksOf = (
  { closes }: SpotlightInMemory,
  matching: (during: Kind) => boolean,
): boolean[] => [
  ...new Set(
    closes
      .filter(({ during }) => matching(during))
      .map(({ reconciled }) => reconciled),
  ),
];

const driver = async (
  { forgotten: closedBefore, arrivals }: Plan,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> => {
  const spotlight = new SpotlightInMemory({ closedBefore });

  for (const each of arrivals) {
    await spotlight.receive(each);
  }

  observe('errors', spotlight.errors);
  observe('state', spotlight.state);
  observe('told', spotlight.told);
  observe('task', spotlight.taskState);
  observe('head', spotlight.head);
  observe('suites', spotlight.suites);
  observe('idle', spotlight.idle);
  observe(
    'closes from their own webhook',
    marksOf(spotlight, (during) => CLOSES.includes(during)),
  );
  observe(
    'closes from another webhook',
    marksOf(spotlight, (during) => !CLOSES.includes(during)),
  );
};

const AUTHORITY =
  'Decision by leon-liang (GitHub leon-liang), 2026-12-22: approved for every GitHub history, whatever order its webhooks arrive in.';
const LIMITS =
  'Not a close and a reopen in one second, the same webhook twice, or a merge whose commit GitHub does not name yet.';

// 1. The newest thing GitHub said of the state wins, so the model reads the last step of the walk.
oracleProperty({
  id: 'pull-request-state',
  law: {
    statement:
      "For every GitHub history, whatever order its webhooks arrive in, the stored state is GitHub's latest state.",
    authority: AUTHORITY,
    limits: LIMITS,
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.closedBy',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.closing',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.reopenedBy',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.stageShownBy',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.lastClosedAt',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.closed',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.reopened',
  ],
  histories,
  resolve,
  model,
  reached,
  driver,
  check: (_plan, observations, { state, closedAt }): Verdict =>
    differs('state', 'latest state', seen(observations, 'state'), {
      state,
      closedAt,
    }) ?? pass,
  calibrations: [
    {
      name: 'the late close wins',
      law: 'latest state',
      history: { constructed: 'a close overtaken by its reopen' },
      corrupt: saying('state', { state: 'closed', closedAt: 1 }),
    },
  ],
});

// 2. A task acts on what it was last told, so the last word must be the state GitHub ended in.
oracleProperty({
  id: 'pull-request-told-to-tasks',
  law: {
    statement:
      'For every GitHub history, whatever order its webhooks arrive in, the last close, merge or reopen announced to tasks matches that state, even if an earlier close or reopen webhook was lost.',
    authority: AUTHORITY,
    limits: `${LIMITS} Not a lost webhook that no later one follows, nor events that reach a task out of order.`,
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.closedBy',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.closing',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.fromReopenWebhook',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.reopenedBy',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.stageShownBy',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.firstShownBy',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.reopenedSince',
    'src/contexts/work/domain/value-objects/owned-pull-request.vo.ts#OwnedPullRequest.closed',
    'src/contexts/work/domain/value-objects/owned-pull-request.vo.ts#OwnedPullRequest.reopened',
  ],
  histories,
  resolve,
  model,
  reached,
  driver,
  check: (_plan, observations, { state }): Verdict => {
    return (
      differs('told', 'last announcement', seen(observations, 'told'), state) ??
      differs(
        'task',
        'what the task believes',
        seen(observations, 'task'),
        state,
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'the task never hears of the merge',
      law: 'last announcement',
      history: { constructed: 'a merge after a lost reopen' },
      corrupt: saying('told', 'closed'),
    },
    {
      name: 'the task keeps the first close',
      law: 'what the task believes',
      history: { constructed: 'a merge after a lost reopen' },
      corrupt: saying('task', 'closed'),
    },
  ],
});

// 3. A push names the commit. With no push yet, a check may name the first commit, or nothing does.
oracleProperty({
  id: 'pull-request-latest-commit',
  law: {
    statement:
      'For every GitHub history, whatever order its webhooks arrive in, the stored commit is the one from the newest push.',
    authority: AUTHORITY,
    limits:
      'Of two pushes in one second, the one that arrives last. Not a push back to an earlier commit.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.recordPush',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.pushed',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.pushedAfter',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.pushedTo',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.pushed',
  ],
  histories,
  resolve,
  model,
  reached,
  driver,
  check: (_plan, observations, { head, pushed }): Verdict => {
    const stored = seen(observations, 'head');

    return !pushed && stored === null
      ? pass
      : (differs('head', 'newest push', stored, head) ?? pass);
  },
  calibrations: [
    {
      name: 'the late push wins',
      law: 'newest push',
      history: { constructed: 'a push overtaken by a newer push' },
      corrupt: saying('head', commit(2)),
    },
  ],
});

// 4. GitHub reports a suite once, so one that is dropped never comes back.
oracleProperty({
  id: 'pull-request-checks',
  law: {
    statement:
      'For every GitHub history, whatever order its webhooks arrive in, while the pull request is open, every result reported for its latest commit is kept.',
    authority: AUTHORITY,
    limits:
      'Of a suite that completes again, the newest result. Not checks that arrive before the pull request is known or complete while it is closed, or a push back to an earlier commit.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.reportCheckSuite',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.recordPush',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.reported',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.pushedTo',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.movedTo',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.on',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.keeping',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.guessing',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.checkSuiteCompleted',
  ],
  histories,
  resolve,
  model,
  reached,
  driver,
  check: (_plan, observations, { state, suites }): Verdict =>
    state === 'open'
      ? (differs(
          'suites',
          'checks of the latest commit',
          seen(observations, 'suites'),
          suites.map(({ id, conclusion, at }) => ({ id, conclusion, at })),
        ) ?? pass)
      : pass,
  calibrations: [
    {
      name: 'the push forgets the checks',
      law: 'checks of the latest commit',
      history: {
        constructed: 'checks that overtake the push of their commit',
      },
      corrupt: saying('suites', []),
    },
  ],
});

// 5. A webhook that fails is sent again and fails again, so no order may make one fail.
oracleProperty({
  id: 'pull-request-no-errors',
  law: {
    statement:
      'For every GitHub history, no order in which its webhooks arrive makes processing one fail.',
    authority: AUTHORITY,
    limits: 'Not a failure of the database or of GitHub.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.closing',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.reopenedBy',
  ],
  histories,
  resolve,
  model,
  reached,
  driver,
  check: (_plan, observations): Verdict =>
    differs('errors', 'no errors', seen(observations, 'errors'), []) ?? pass,
  calibrations: [
    {
      name: 'a reopen of a merged pull request fails',
      law: 'no errors',
      history: { constructed: 'a reopen overtaken by a merge' },
      corrupt: saying('errors', ['cannot reopen while merged']),
    },
  ],
});

// 6. Integrations react to a close from its webhook, and to a reconciled one from its announcement, so a
// wrong mark means they react twice or never.
oracleProperty({
  id: 'pull-request-close-mark',
  law: {
    statement:
      'For every GitHub history, whatever order its webhooks arrive in, an announced close is marked as reconciled exactly when a webhook other than one of a close showed it.',
    authority:
      "PullRequest in pull-request.aggregate.ts: a close whose own webhook never came is announced 'as reconciled', and one that Spotlight first hears of by its close 'as for any other'.",
    limits: `${LIMITS} Not a close whose own webhook arrives after another showed it: it stays marked.`,
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.closing',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.stageShownBy',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.closed',
  ],
  histories,
  resolve,
  model,
  reached,
  driver,
  check: (_plan, observations): Verdict => {
    const own = seen(observations, 'closes from their own webhook');
    const other = seen(observations, 'closes from another webhook');

    return (
      (Array.isArray(own) && own.includes(true)
        ? differs('closes from their own webhook', 'reconciled mark', own, [
            false,
          ])
        : undefined) ??
      (Array.isArray(other) && other.includes(false)
        ? differs('closes from another webhook', 'reconciled mark', other, [
            true,
          ])
        : undefined) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'a close from its own webhook is marked',
      law: 'reconciled mark',
      history: { constructed: 'a close that overtakes the opening' },
      corrupt: saying('closes from their own webhook', [true]),
    },
  ],
});

// Not one of the five approved laws: what the code says of the commits it keeps.
oracleProperty({
  id: 'pull-request-idle-commits',
  law: {
    statement:
      'For every GitHub history, whatever order its webhooks arrive in, a commit with no checks left does not wait for a push.',
    authority:
      "PullRequestChecks in pull-request-checks.vo.ts: 'A push sets the head and drops what completed on other commits before it.'",
    limits: LIMITS,
  },
  owns: [
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.pushedTo',
  ],
  histories,
  resolve,
  model,
  reached,
  driver,
  check: (_plan, observations): Verdict =>
    differs('idle', 'none waits idle', seen(observations, 'idle'), 0) ?? pass,
  calibrations: [
    {
      name: 'a commit waits with nothing',
      law: 'none waits idle',
      history: { constructed: 'a push overtaken by a newer push' },
      corrupt: saying('idle', 1),
    },
  ],
});
