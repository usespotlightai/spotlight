// The runs a replay starts, against those that the rule before this one would have started from the same runs.
//
// That rule took a run without a price for a priced one: any run that ended lifted the limit of two, and any run that
// ended shared in the mean cost. The rule now is stricter, so a replay that is alone in its team can start no run that the old one held back.
//
//   three runs ended without a price           // → it had ten out, and now has two
//   one of 30, one without a price             // → it took the next for 15, and now takes it for 30
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import {
  aReplay,
  endOf,
  FINGERPRINT,
  later,
  measuresSpending,
  NOW,
  ranToEnd,
  runIds,
  slots,
} from '@replays/domain/replays.fake-spec';
import { dispatchedInTurn } from '@replays/domain/services/replay-dispatch';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const TASKS = 20;

const CEILING = 100;

const RATE = 10;

// As many as a replay outside a search ever has out.
const MOST = 10;

interface Ended {
  readonly dollars: number;
  readonly unpriced: number;
  readonly euros?: true;
  // Its runner's usage limit stopped it, so its task waits to run again, and only what it spent is left of it.
  readonly limited?: true;
}

const ENDED = {
  'without a price': { dollars: 0, unpriced: 1 },
  'of 0.01 with a call without a price': { dollars: 0.01, unpriced: 1 },
  'that spent nothing': { dollars: 0, unpriced: 0 },
  'in euros': { dollars: 0, unpriced: 0, euros: true },
  'of 5': { dollars: 5, unpriced: 0 },
  'of 30': { dollars: 30, unpriced: 0 },
  'of 30 with a call without a price': { dollars: 30, unpriced: 1 },
  'of 30, stopped at its limit': { dollars: 30, unpriced: 0, limited: true },
  'without a price, stopped at its limit': {
    dollars: 0,
    unpriced: 1,
    limited: true,
  },
} as const satisfies Record<string, Ended>;

interface History {
  readonly rate: number | null;
  // How many go on from the start.
  readonly out: number;
  // The others start and end one by one.
  readonly ended: readonly (keyof typeof ENDED)[];
}

const KINDS = Object.keys(ENDED).filter(
  (each): each is keyof typeof ENDED => each in ENDED,
);

const histories: readonly History[] = [null, RATE].flatMap((rate) =>
  [0, 1, 2].flatMap((out) =>
    sequences(KINDS, 3).map((ended) => ({ rate, out, ended })),
  ),
);

const endedAs = (kind: keyof typeof ENDED): Ended => ENDED[kind];

// How many runs start at each step by the rule before this one: each of those that end, and then all that may.
const startedBefore = ({ rate, out, ended }: History): readonly number[] => {
  let charged = 0;
  let ran = 0;
  const pays = (inFlight: number): boolean =>
    ran === 0 || charged + (charged * (inFlight + 1)) / ran <= CEILING;
  const starts: number[] = [];

  for (const kind of ended) {
    const { dollars, unpriced, euros, limited } = endedAs(kind);

    if (!pays(out)) {
      starts.push(0);
      continue;
    }
    starts.push(1);
    charged += dollars + (rate ?? 0) * (unpriced + (euros ? 1 : 0));
    ran += limited ? 0 : 1;
  }

  let more = 0;

  while (out + more < (ran > 0 ? MOST : 2) && pays(out + more)) {
    more += 1;
  }

  return [...starts, more];
};

const isCounts = (value: unknown): value is readonly number[] =>
  Array.isArray(value) && value.every((each) => typeof each === 'number');

oracleProperty({
  id: 'replay-runs-never-more',
  law: {
    statement:
      'Whatever its runs cost, and whether anybody could price them, a replay outside a search that is alone in its team starts no run that it would not have started, with the same runs ended and out, when a run without a price still counted as a priced one: not at once, and not under its ceiling.',
    authority:
      "The decision that holding runs without a price to two may make a calibration slower but never dearer; replay.aggregate.ts, at runsToAverageOver; replay.aggregate.spec.ts: 'counts what a run stopped by its runner’s limit cost before any of its runs is priced, as it always did'.",
    limits:
      'One replay alone, with up to two runs that go on and three that end one by one, and what it starts next where the hosts have slots for 10. Where a team has several replays, the slots that one leaves can go to the next, which never gets more than its own ceiling pays: that is in replay-runs-at-once. It goes by one decision at a time, not by whole replays: with fewer runs out, a replay can learn later that a run was dear, and so end with more of them than before.',
  },
  owns: [
    'src/contexts/replays/domain/services/replay-dispatch.ts#dispatchedInTurn',
    'src/contexts/replays/domain/aggregates/replay.aggregate.ts#Replay.reserving',
    'src/contexts/replays/domain/aggregates/replay.aggregate.ts#Replay.hasPricedRun',
  ],
  histories,
  label: ({ rate, out, ended }) =>
    `${rate === null ? 'no rate' : 'a rate'}, ${out} out, ended: ${ended.join(', ') || 'none'}`,
  model: (history) => ({ starts: startedBefore(history) }),
  driver: noting(({ rate, out, ended }: History, observe) => {
    const ids = runIds();
    const starts: number[] = [];
    let replay: Replay = aReplay({
      count: TASKS,
      ceiling: CEILING,
      ...(rate === null ? {} : { unpricedRate: rate }),
    }).reserving(slots(out), ids, NOW);

    for (const kind of ended) {
      const { dollars, unpriced, euros, limited } = endedAs(kind);
      const known = new Set(replay.occupying.map(({ run }) => run?.value));
      const reserved = replay.reserving([out], ids, NOW);
      const run = reserved.occupying.find(
        (each) => !known.has(each.run?.value),
      )?.run;

      starts.push(run ? 1 : 0);
      if (run) {
        const spent = measuresSpending(
          ModelSpent.of(
            [
              ...(dollars > 0 ? [Money.of(dollars, 'USD')] : []),
              ...(euros ? [Money.of(12, 'EUR')] : []),
            ],
            unpriced,
          ),
        );

        replay = limited
          ? reserved
              .confirm(run, FINGERPRINT, NOW)
              .recordRunEnd(run, endOf('failed', { failure: 'usage-limited' }))
              .measure(run, spent, later(61_000))
          : ranToEnd(reserved, run, 'completed', spent);
      }
    }

    const changed = dispatchedInTurn([replay], ids, () => 0, 2 * MOST, NOW);

    observe('starts', [
      ...starts,
      changed.reduce(
        (sum, each) => sum + each.occupying.length - replay.occupying.length,
        0,
      ),
    ]);
  }),
  check: (_history, observations, expected): Verdict => {
    const starts = seen(observations, 'starts');

    return (
      differs('error', 'no failure', seen(observations, 'error'), null) ??
      differs(
        'starts',
        'no run starts that did not before',
        isCounts(starts) &&
          starts.length === expected.starts.length &&
          starts.every((each, at) => each <= (expected.starts[at] ?? 0)),
        true,
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'a run too many',
      law: 'no run starts that did not before',
      history: { enumerated: 0 },
      corrupt: saying('starts', [3]),
    },
    {
      name: 'nobody counted',
      law: 'no run starts that did not before',
      history: { enumerated: 0 },
      corrupt: saying('starts', []),
    },
  ],
});
