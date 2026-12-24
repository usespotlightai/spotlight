// The order of a pull request's closes, merges and reopenings, as the GitHub context tells it to the others. They hear of
// them in any order, and all end where GitHub's own record does.
//
//   reopened, then closed, in one second; the task hears of the close first
//   // → the task says closed, as the record does
import { PullRequestClosed } from '@github/domain/events/pull-request-closed.event';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen, sequences } from './histories';
import {
  commit,
  type Happened,
  heardAs,
  SpotlightInMemory,
  type State,
} from './pull-request-webhooks';

const TURNS = ['closed', 'merged', 'reopened', 'edit'] as const;

type Turn = (typeof TURNS)[number];

interface History {
  readonly turns: readonly Turn[];
  // GitHub's times are whole seconds.
  readonly apart: 0 | 1;
}

// Only what can happen: a merged pull request stays merged, and only a closed one reopens.
const possible = (turns: readonly Turn[]): boolean => {
  let state: State = 'open';

  for (const turn of turns) {
    if (turn === 'edit') {
      continue;
    }
    if (state === 'merged' || (turn === 'reopened') !== (state === 'closed')) {
      return false;
    }
    state = turn === 'reopened' ? 'open' : turn;
  }

  return true;
};

const happenedIn = ({ turns, apart }: History): Happened[] => {
  let state: State = 'open';
  let closedAt: number | null = null;

  return [
    {
      kind: 'opened',
      at: 1,
      state: 'open',
      closedAt: null,
      head: commit(1),
      suite: null,
    },
    ...turns.map((turn, index): Happened => {
      const at = 10 + index * apart;

      if (turn !== 'edit') {
        state = turn === 'reopened' ? 'open' : turn;
        closedAt = turn === 'reopened' ? null : at;
      }

      return { kind: turn, at, state, closedAt, head: commit(1), suite: null };
    }),
  ];
};

oracleProperty({
  id: 'pull-request-order',
  law: {
    statement:
      'Each close, merge and reopening of a pull request that Spotlight tells of has a later time than the one before, also within one second of GitHub. So whoever hears of all of them, in any order and however often, ends where the last one left it.',
    authority:
      "pull-request-closed.integration-event.ts, at stateAt: 'The order of its closes, merges and reopens, as the GitHub context decided it: each is later than the one before, however late it arrives.' CONTRIBUTING.md: 'No context re-derives a concept it does not own.'",
    limits:
      'Up to five things in the order GitHub sent them. Webhooks that arrive out of order are in pull-request-state.oracle.test.mts.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.nextStateAt',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.closing',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.reopenedBy',
    'src/contexts/work/domain/value-objects/owned-pull-request.vo.ts#OwnedPullRequest.closed',
    'src/contexts/work/domain/value-objects/owned-pull-request.vo.ts#OwnedPullRequest.reopened',
    'src/contexts/work/domain/value-objects/owned-pull-request.vo.ts#OwnedPullRequest.isNews',
  ],
  histories: sequences(TURNS, 5)
    .filter(possible)
    .flatMap((turns) =>
      ([0, 1] as const).map((apart): History => ({ turns, apart })),
    ),
  label: ({ turns, apart }) =>
    `${turns.join('; ') || 'nothing'}, ${apart === 0 ? 'in one second' : 'a second apart'}`,
  resolve: (history: History) => history,
  model: ({ turns }) => {
    const settling = turns.filter((turn) => turn !== 'edit');
    const [last = 'reopened'] = settling.slice(-1);

    return {
      announced: settling,
      state: last === 'reopened' ? ('open' as const) : last,
    };
  },
  driver: noting(async (history, observe) => {
    const spotlight = new SpotlightInMemory();

    for (const each of happenedIn(history)) {
      await spotlight.receive(each);
    }

    const { announced } = spotlight;
    const times = announced.map(({ stateAt }) => stateAt.getTime());

    observe('errors', spotlight.errors);
    observe(
      'announced',
      announced.map((each) =>
        each instanceof PullRequestClosed
          ? each.merge
            ? 'merged'
            : 'closed'
          : 'reopened',
      ),
    );
    observe(
      'in order',
      times.every((time, index) => index === 0 || time > times[index - 1]),
    );
    observe('heard', [
      ...new Set(
        orders(announced)
          .filter((each) => each.length === announced.length)
          .flatMap((each) => [heardAs(each), heardAs([...each, ...each])]),
      ),
    ]);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('errors', 'no errors', seen(observations, 'errors'), []) ??
    differs(
      'announced',
      'each is told',
      seen(observations, 'announced'),
      expected.announced,
    ) ??
    differs(
      'in order',
      'each is later than the one before',
      seen(observations, 'in order'),
      true,
    ) ??
    differs('heard', 'all end where it did', seen(observations, 'heard'), [
      expected.state,
    ]) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'each is told',
      history: { enumerated: 0 },
      corrupt: saying('announced', ['closed']),
    },
    {
      name: 'two have one time',
      law: 'each is later than the one before',
      history: { enumerated: 0 },
      corrupt: saying('in order', false),
    },
    {
      name: 'one ends elsewhere',
      law: 'all end where it did',
      history: { enumerated: 0 },
      corrupt: saying('heard', ['open', 'closed']),
    },
  ],
});
