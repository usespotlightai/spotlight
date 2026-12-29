// What Spotlight makes of pull request webhooks at the edges: ones it cannot use, checks that no push names
// the commit of, and checks it runs again itself.
//
//   receive(close, address not https)            // → nothing changes
//   receive(checks of A at 1, checks of B at 2)  // → latest commit B
//   receive(checks fail), run again later        // → stays scheduled
//   receive(same checks complete again)          // → no longer scheduled
//
// Each law is one the code states already, in its comments and plain tests; none is a new decision.
// The spaces are small, so every history in them runs.
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen, sequences } from './histories';
import {
  commit,
  type Defect,
  type Happened,
  type Kind,
  SpotlightInMemory,
  type Suite,
} from './pull-request-webhooks';

const OPENED: Happened = {
  kind: 'opened',
  at: 0,
  state: 'open',
  closedAt: null,
  head: commit(1),
  suite: null,
};

const checksOf = (suite: Suite): Happened => ({
  ...OPENED,
  kind: 'checks',
  at: suite.at,
  suite,
});

// ---- 1. Webhooks Spotlight cannot use ----

interface Unusable {
  readonly kind: Exclude<Kind, 'opened' | 'edit'>;
  readonly because: Defect | 'past retention';
}

const KINDS: readonly Unusable['kind'][] = [
  'closed',
  'merged',
  'reopened',
  'push',
  'checks',
];

const LONG_AFTER = new Date('2027-08-01T08:00:00Z');

const webhookOf = (kind: Unusable['kind'] | 'edit'): Happened => {
  const settled = kind === 'closed' || kind === 'merged';

  return kind === 'checks'
    ? checksOf({ id: 1, head: commit(1), conclusion: 'failure', at: 1 })
    : {
        ...OPENED,
        kind,
        at: 1,
        state: settled ? kind : 'open',
        closedAt: settled ? 1 : null,
        head: kind === 'push' ? commit(2) : commit(1),
      };
};

// A bad address names no pull request, so not even a known one changes. The others hold too little, or are too
// old, to take in a pull request that is not known.
oracleProperty({
  id: 'unusable-pull-request-webhook',
  law: {
    statement:
      'A pull request webhook whose address is not https changes nothing, and one without a full snapshot, or past retention, takes in no unknown pull request. None of them fails.',
    authority:
      "Plain tests of PullRequestSync, 'does not record what GitHub says of a pull request already past retention', and of PullRequestUrl, which must use https.",
    limits:
      'Not every way a payload can be damaged: the address, the title and the age stand for them.',
  },
  owns: [
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.closed',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.reopened',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.pushed',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.checkSuiteCompleted',
  ],
  histories: (['address', 'title', 'past retention'] as const).flatMap(
    (because) => KINDS.map((kind): Unusable => ({ kind, because })),
  ),
  label: ({ kind, because }) => `${kind}, ${because}`,
  model: ({ because }) =>
    because === 'address'
      ? { stored: true, state: 'open', told: 'open', head: null, errors: [] }
      : { stored: false, state: null, told: 'open', head: null, errors: [] },
  driver: noting(async ({ kind, because }, observe) => {
    const spotlight = new SpotlightInMemory(
      because === 'past retention' ? { now: LONG_AFTER } : {},
    );

    if (because === 'address') {
      await spotlight.receive(OPENED);
    }

    await spotlight.receive(
      webhookOf(kind),
      because === 'past retention' ? null : because,
    );
    observe('after', {
      stored: spotlight.stored,
      state: spotlight.state.state,
      told: spotlight.told,
      head: spotlight.head,
      errors: spotlight.errors,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'after',
      'changes nothing',
      seen(observations, 'after'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'the webhook fails',
      law: 'changes nothing',
      history: { enumerated: 0 },
      corrupt: saying('after', { errors: ['closed at 1: no address'] }),
    },
  ],
});

// ---- 2. No push named the commit ----

// A failure on GitHub's side can be heard of as a run again alone.
interface Heard extends Suite {
  readonly by?: 'rerun';
}

const SUITES: readonly Heard[] = [
  { id: 1, head: commit(1), conclusion: 'failure', at: 1 },
  { id: 2, head: commit(2), conclusion: 'failure', at: 2 },
  { id: 3, head: commit(1), conclusion: 'success', at: 3 },
  { id: 4, head: commit(2), conclusion: 'success', at: 4 },
  { id: 5, head: commit(1), conclusion: 'failure', at: 5, by: 'rerun' },
  { id: 6, head: commit(3), conclusion: 'failure', at: 2 },
];

// Its push can be lost, and then the checks are all that tells which commit is the latest.
oracleProperty({
  id: 'latest-commit-without-a-push',
  law: {
    statement:
      'Until a push names the latest commit, the latest completed suite names it, whatever order the suites arrive in, and every suite of that commit is kept, as is its run again. Of two in one second, the first heard of names it.',
    authority:
      "PullRequestChecks in pull-request-checks.vo.ts: 'Until a push names the head, the latest completed suite names it.'",
    limits: 'Up to four suites.',
  },
  owns: [
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.reported',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.movedTo',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.on',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.keeping',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.guessing',
  ],
  histories: orders(SUITES).filter((suites) => suites.length < 5),
  label: (suites) => `suites ${suites.map(({ id }) => id).join(', ')}`,
  model: (suites) => {
    // Of two in one second, the one heard of first.
    const latest = suites.reduce<Heard | null>(
      (before, each) => (before && before.at >= each.at ? before : each),
      null,
    );
    const ofHead = SUITES.filter(
      (each) => each.head === latest?.head && suites.includes(each),
    );

    return {
      head: latest?.head ?? null,
      suites: ofHead
        .filter(({ by }) => by === undefined)
        .map(({ id, conclusion, at }) => ({ id, conclusion, at })),
      reruns: ofHead.filter(({ by }) => by === 'rerun').map(({ id }) => id),
    };
  },
  driver: noting(async (suites, observe) => {
    const spotlight = new SpotlightInMemory();

    await spotlight.receive(OPENED);

    for (const each of suites) {
      await (each.by === 'rerun'
        ? spotlight.rerunLater(each)
        : spotlight.receive(checksOf(each)));
    }

    observe('checks', {
      head: spotlight.head,
      suites: spotlight.suites,
      reruns: spotlight.reruns,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'checks',
      'the latest suite names the commit',
      seen(observations, 'checks'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'no commit is named',
      law: 'the latest suite names the commit',
      history: { enumerated: 1 },
      corrupt: saying('checks', { head: null, suites: [], reruns: [] }),
    },
  ],
});

// ---- 3. Checks that Spotlight runs again ----

type Turn =
  | 'its commit is pushed'
  | 'fails'
  | 'is run again later'
  | 'completes again'
  | 'another fails';

const FAILED: Suite = {
  id: 1,
  head: commit(2),
  conclusion: 'failure',
  at: 2,
};

const pushOf = (n: number, at: number): Happened => ({
  ...OPENED,
  kind: 'push',
  at,
  head: commit(n),
});

// GitHub's report of the failure and the run again that Spotlight schedules for it can come in either order.
oracleProperty({
  id: 'scheduled-rerun',
  law: {
    statement:
      'A run again scheduled for a failed suite stays until that suite completes again, whatever order its reports and the push of its commit arrive in and whatever other suites do.',
    authority:
      "Plain tests of PullRequestChecks: 'keeps the rerun when the failure it reruns is reported' and 'drops the rerun once the suite completed again'.",
    limits: 'Not asking GitHub to run it.',
  },
  owns: [
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#knowsAtOrAfter',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.rerunning',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.reported',
  ],
  histories: orders<Turn>([
    'its commit is pushed',
    'fails',
    'is run again later',
    'completes again',
    'another fails',
  ]),
  label: (turns) => (turns.length > 0 ? turns.join(', ') : 'nothing'),
  model: (turns) =>
    turns.includes('its commit is pushed') &&
    turns.includes('is run again later') &&
    !turns.includes('completes again')
      ? [FAILED.id]
      : [],
  driver: noting(async (turns, observe) => {
    const spotlight = new SpotlightInMemory();
    const take: Record<Turn, () => Promise<void>> = {
      'its commit is pushed': () => spotlight.receive(pushOf(2, 1)),
      fails: () => spotlight.receive(checksOf(FAILED)),
      'is run again later': () => spotlight.rerunLater(FAILED),
      'completes again': () =>
        spotlight.receive(
          checksOf({ ...FAILED, conclusion: 'success', at: 4 }),
        ),
      'another fails': () =>
        spotlight.receive(checksOf({ ...FAILED, id: 2, at: 3 })),
    };

    await spotlight.receive(OPENED);
    await spotlight.receive(pushOf(1, 0));

    for (const turn of turns) {
      await take[turn]();
    }

    observe('reruns', spotlight.reruns);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'reruns',
      'stays until it completes again',
      seen(observations, 'reruns'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'a run again nobody asked for',
      law: 'stays until it completes again',
      history: { enumerated: 0 },
      corrupt: saying('reruns', [2]),
    },
  ],
});

// ---- 4. What waits for a push ----

type Waiting =
  | 'fails at 2'
  | 'fails at 3'
  | 'fails at 4'
  | 'a newer push, at 3'
  | 'a push, at 5';

// Kept for no longer than it takes: a push says which commits are past.
oracleProperty({
  id: 'what-waits-for-a-push',
  law: {
    statement:
      'Checks on another commit than the latest wait with their run again for its push. A push drops those that failed before it, and a commit with none left.',
    authority:
      "PullRequestChecks in pull-request-checks.vo.ts: 'a suite that completed on another commit since the last push waits elsewhere, with its rerun, for a push that names its commit'.",
    limits:
      'Checks that arrive after a push they failed before wait until the next.',
  },
  owns: [
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.pushedTo',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.keeping',
  ],
  histories: orders<Waiting>([
    'fails at 2',
    'fails at 3',
    'fails at 4',
    'a newer push, at 3',
    'a push, at 5',
  ]),
  label: (turns) => turns.join(', ') || 'nothing',
  model: (turns) => {
    const at = (turn: Waiting): number => Number(turn.slice(-1));
    // A push that arrives after a newer one says nothing.
    const pushes = turns.filter(
      (turn, index) =>
        turn.startsWith('a ') &&
        turns
          .slice(0, index)
          .every((each) => !each.startsWith('a ') || at(each) < at(turn)),
    );

    return turns
      .filter(
        (turn, index) =>
          turn.startsWith('fails') &&
          pushes.every(
            (push) => turns.indexOf(push) < index || at(push) <= at(turn),
          ),
      )
      .map(at)
      .sort((one, other) => one - other);
  },
  driver: noting(async (turns, observe) => {
    const spotlight = new SpotlightInMemory();
    const fails = async (at: number): Promise<void> => {
      const suite = { id: at, head: commit(2), conclusion: 'failure', at };

      await spotlight.receive(checksOf(suite));
      await spotlight.rerunLater(suite);
    };
    const take: Record<Waiting, () => Promise<void>> = {
      'fails at 2': () => fails(2),
      'fails at 3': () => fails(3),
      'fails at 4': () => fails(4),
      'a newer push, at 3': () => spotlight.receive(pushOf(3, 3)),
      'a push, at 5': () => spotlight.receive(pushOf(5, 5)),
    };

    await spotlight.receive(OPENED);
    await spotlight.receive(pushOf(1, 0));

    for (const turn of turns) {
      await take[turn]();
    }

    observe('waiting', spotlight.waiting);
  }),
  check: (_turns, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('waiting', 'waits for a push', seen(observations, 'waiting'), {
      // All of them are on one commit.
      commits: expected.length > 0 ? 1 : 0,
      suites: expected,
      reruns: expected,
    }) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'checks nobody reported wait',
      law: 'waits for a push',
      history: { enumerated: 0 },
      corrupt: saying('waiting', { suites: [2], reruns: [] }),
    },
  ],
});

// ---- 5. Closes and reopenings in one second ----

// The edit was made while it was open, so one that arrives after a close was overtaken by it.
type Settling = 'closed' | 'merged' | 'reopened' | 'edit';

const settledBy = (turns: readonly Settling[]): Settling =>
  turns.filter((turn) => turn !== 'edit').pop() ?? 'reopened';

// GitHub's times cannot order them, so what arrives last holds, as with two pushes.
oracleProperty({
  id: 'settled-in-one-second',
  law: {
    statement:
      'When a pull request closes, merges or reopens more than once in one second, and those webhooks arrive in order, it is stored as the last of them says, and the last announcement matches. An edit of that second, made while it was open, changes neither, even when it arrives after the close.',
    authority:
      'Laws 1 and 2 of pull-request-state.oracle.test.mts, approved by leon-liang (GitHub leon-liang), 2026-12-22.',
    limits:
      'Not closes and reopenings of one second that arrive out of order, or a reopening of that second whose own webhook is lost.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.reopenedBy',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.olderThanClose',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.newerThanClose',
  ],
  histories: sequences<Settling>(
    ['closed', 'merged', 'reopened', 'edit'],
    4,
  ).filter((turns) =>
    turns.every((turn, index) => {
      const before = settledBy(turns.slice(0, index));

      return turn === 'edit'
        ? true
        : turn === 'reopened'
          ? before === 'closed'
          : before === 'reopened';
    }),
  ),
  label: (turns) => turns.join(', ') || 'nothing',
  model: (turns) => {
    const last = settledBy(turns);
    const state = last === 'reopened' ? 'open' : last;

    return { state, closedAt: state === 'open' ? null : 1, told: state };
  },
  driver: noting(async (turns, observe) => {
    const spotlight = new SpotlightInMemory();

    await spotlight.receive(OPENED);

    for (const kind of turns) {
      await spotlight.receive(webhookOf(kind));
    }

    observe('settled', { ...spotlight.state, told: spotlight.told });
  }),
  check: (_turns, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'settled',
      'the last one holds',
      seen(observations, 'settled'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'it closed by itself',
      law: 'the last one holds',
      history: { enumerated: 0 },
      corrupt: saying('settled', {
        state: 'closed',
        closedAt: 1,
        told: 'open',
      }),
    },
  ],
});

// ---- 6. How many commits wait ----

interface Crowd {
  // How many other commits had checks, each a second after the one before.
  readonly commits: 9 | 10 | 11 | 12;
  readonly heard: 'in order' | 'latest first';
  readonly pushed: boolean;
}

oracleProperty({
  id: 'commits-that-wait',
  law: {
    statement:
      'Of the commits whose push has not arrived, the ten whose checks completed last wait, whatever order they are heard of in, and whether or not a push named the latest commit.',
    authority:
      "PullRequestChecks in pull-request-checks.vo.ts: 'Only the commits heard of last wait, so a push that never arrives does not keep them all.'",
    limits: 'One check on each commit.',
  },
  owns: [
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#latestOf',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#lastHeardOf',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.movedTo',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.keeping',
  ],
  histories: ([9, 10, 11, 12] as const).flatMap((commits) =>
    (['in order', 'latest first'] as const).flatMap((heard) =>
      [true, false].map((pushed): Crowd => ({ commits, heard, pushed })),
    ),
  ),
  label: ({ commits, heard, pushed }) =>
    `${commits} commits ${heard}, ${pushed ? 'after a push' : 'before any push'}`,
  model: ({ commits, pushed }) => {
    const waiting = Array.from({ length: commits }, (_, index) => index + 1)
      // Before any push, the latest names the head, so it does not wait.
      .slice(0, pushed ? commits : -1)
      .slice(-10);

    // Every second one is heard of as a run again alone.
    return {
      commits: waiting.length,
      suites: waiting.filter((each) => each % 2 === 1),
      reruns: waiting.filter((each) => each % 2 === 0),
    };
  },
  driver: noting(async ({ commits, heard, pushed }, observe) => {
    const spotlight = new SpotlightInMemory();
    const inOrder = Array.from({ length: commits }, (_, index) => index + 1);

    await spotlight.receive(OPENED);

    if (pushed) {
      await spotlight.receive(pushOf(100, 0));
    }

    for (const at of heard === 'in order' ? inOrder : inOrder.reverse()) {
      const suite = { id: at, head: commit(at), conclusion: 'failure', at };

      await (at % 2 === 1
        ? spotlight.receive(checksOf(suite))
        : spotlight.rerunLater(suite));
    }

    observe('waiting', spotlight.waiting);
  }),
  check: (_crowd, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'waiting',
      'the latest ten wait',
      seen(observations, 'waiting'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'none waits',
      law: 'the latest ten wait',
      history: { enumerated: 0 },
      corrupt: saying('waiting', { suites: [], reruns: [] }),
    },
  ],
});
