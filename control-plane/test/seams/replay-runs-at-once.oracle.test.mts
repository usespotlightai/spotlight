// How many paid runs the replays of a workspace have out at once, while runs end one by one and tell what they cost.
//
//   no run of a calibration is priced yet      // → two are out, however many slots the hosts have
//   nine ended, and nobody could price them   // → still two
//   its runs cost 30 of a ceiling of 100       // → no run starts that the ceiling could not pay
//   another team replays too                   // → the two share half the slots, and each has its two
import { Replay } from '@replays/domain/aggregates/replay.aggregate';
import {
  aBudget,
  aSearch,
  aSet,
  BY,
  candidateOf,
  later,
  measuresSpending,
  SEARCH_ID,
  STATION,
} from '@replays/domain/replays.fake-spec';
import type { EntryMeasures } from '@replays/domain/value-objects/entry-measures.vo';
import { MeteredUse } from '@replays/domain/value-objects/metered-use.vo';
import { ModelSpent } from '@replays/domain/value-objects/model-spent.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { A_TEAM_JUDGE } from '@replays/domain/value-objects/team-judge.fake-spec';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import { SharedReplayRuns } from './replay-runs-in-memory';

const TASKS = 14;

const CEILING = 100;

const SEARCH_RUNS = 3;

// What a replay with a rate is charged for a run that nobody could price: one of a search, or of a check of a pull request.
const RATE = 10;

interface Asked {
  readonly id: string;
  readonly team: string;
  readonly ofSearch: boolean;
  readonly rate: number | null;
  // Which of them started first.
  readonly started: number;
}

const asked = (
  id: string,
  team: string,
  started: number,
  of: 'calibration' | 'check' | 'search' = 'calibration',
): Asked => ({
  id,
  team,
  started,
  ofSearch: of === 'search',
  rate: of === 'calibration' ? null : RATE,
});

const REPLAYS = {
  'one replay': [asked('a', 'team_1', 1)],
  'one with a rate': [asked('a', 'team_1', 1, 'check')],
  'two of a team, the older one second': [
    asked('a', 'team_1', 2),
    asked('b', 'team_1', 1),
  ],
  'one of each of two teams': [
    asked('a', 'team_1', 1),
    asked('b', 'team_2', 2),
  ],
  'one of a team and one of its search': [
    asked('a', 'team_1', 2),
    asked('b', 'team_1', 1, 'search'),
  ],
  'two of a team and one of another': [
    asked('a', 'team_1', 1),
    asked('b', 'team_2', 2),
    asked('c', 'team_1', 3),
  ],
} as const satisfies Record<string, readonly Asked[]>;

// What a run spent: dollars, the currency of the ceiling, euros, and calls that nobody could price.
interface Cost {
  readonly dollars: number | null;
  readonly euros: number | null;
  readonly unpriced: number;
  // What its harness says of what its model did, where the dollars are of its tool calls: 0, as one does that knows no
  // price, or nothing, as the run died before.
  readonly harness?: 'says 0' | 'says nothing';
}

const NOTHING: Cost = { dollars: null, euros: null, unpriced: 0 };

const UNPRICED: Cost = { ...NOTHING, unpriced: 1 };

const dollars = (amount: number): Cost => ({ ...NOTHING, dollars: amount });

const euros = (amount: number): Cost => ({ ...NOTHING, euros: amount });

// What the runs of the tasks cost in turn.
const COSTS = {
  'cheap runs': [dollars(1)],
  'runs of 12': [dollars(12)],
  'runs of 30': [dollars(30)],
  'cheap runs and dear ones': [dollars(2), dollars(41)],
  'runs without a price': [UNPRICED],
  'a first run of 12, and then runs without a price': [
    dollars(12),
    ...Array.from({ length: TASKS - 1 }, () => UNPRICED),
  ],
  'two runs without a price for each of 20': [UNPRICED, UNPRICED, dollars(20)],
  'runs without a price until the tenth, of 5, and those after it': [
    ...Array.from({ length: 9 }, () => UNPRICED),
    ...Array.from({ length: TASKS - 9 }, () => dollars(5)),
  ],
  'a first run that spent nothing, and then runs of 12': [
    NOTHING,
    ...Array.from({ length: TASKS - 1 }, () => dollars(12)),
  ],
  'runs that spent nothing': [NOTHING],
  'runs that cost 0, as their harness says': [dollars(0)],
  'runs in euros': [euros(12)],
  'runs in euros and in dollars': [euros(12), dollars(12)],
  'runs of 12 with a call without a price': [{ ...dollars(12), unpriced: 1 }],
  'runs of which only a tool call of 0.01 has a price': [
    { ...dollars(0.01), unpriced: 1 },
  ],
  'runs whose harness says 0, with a tool call of 0.01': [
    { ...dollars(0.01), harness: 'says 0' },
  ],
  'runs that died before their harness said a thing, with a tool call of 0.01':
    [{ ...dollars(0.01), harness: 'says nothing' }],
  'runs of 12, each second one of a harness that says nothing': [
    { ...dollars(12), harness: 'says nothing' },
    dollars(12),
  ],
  'runs of 12, each second one of a harness that says 0': [
    { ...dollars(12), harness: 'says 0' },
    dollars(12),
  ],
  'runs of 12, each second one with a call without a price': [
    { ...dollars(12), unpriced: 1 },
    dollars(12),
  ],
  'runs of 12 dollars and 12 euros, and then of 12 dollars': [
    { ...dollars(12), euros: 12 },
    ...Array.from({ length: TASKS - 1 }, () => dollars(12)),
  ],
} as const satisfies Record<string, readonly Cost[]>;

const ENDS = [
  'the oldest run ends',
  'the newest run ends',
  'all runs end',
  'the oldest run ends at every other look',
];

interface History {
  readonly replays: keyof typeof REPLAYS;
  readonly costs: keyof typeof COSTS;
  readonly hostSlots: number | null;
  readonly ends: string;
}

const keysOf = <T extends object>(of: T): (keyof T)[] =>
  Object.keys(of).filter((each): each is keyof T & string => each in of);

const histories: readonly History[] = keysOf(REPLAYS).flatMap((replays) =>
  keysOf(COSTS).flatMap((costs) =>
    [null, 0, 1, 5, 6, 12, 16, 20, 40].flatMap((hostSlots) =>
      ENDS.map((ends) => ({ replays, costs, hostSlots, ends })),
    ),
  ),
);

const costOf = (costs: keyof typeof COSTS, task: number): Cost => {
  const its: readonly Cost[] = COSTS[costs];

  return its[task % its.length] ?? NOTHING;
};

const ended = <T,>(
  out: readonly T[],
  ends: string,
  look: number,
): readonly T[] => {
  switch (ends) {
    case 'the oldest run ends at every other look':
      return out.slice(0, look % 2);
    case 'the oldest run ends':
      return out.slice(0, 1);
    case 'the newest run ends':
      return out.slice(-1);
    default:
      return out;
  }
};

const spentOf = (cost: Cost): ModelSpent =>
  ModelSpent.of(
    [
      ...(cost.dollars === null ? [] : [Money.of(cost.dollars, 'USD')]),
      ...(cost.euros === null ? [] : [Money.of(cost.euros, 'EUR')]),
    ],
    cost.unpriced,
  );

const measuresOfCost = (cost: Cost): EntryMeasures =>
  measuresSpending(
    spentOf(cost),
    cost.harness === 'says 0' ? Money.of(0, 'USD') : null,
    cost.harness === undefined
      ? MeteredUse.NONE
      : MeteredUse.of({
          calls: 1,
          inputTokens: 10,
          outputTokens: 10,
          cost: Money.of(cost.dollars ?? 0, 'USD'),
        }),
  );

interface Going {
  readonly asked: Asked;
  next: number;
  out: number[];
  // What each run that ended took of the ceiling, and whether that is its price.
  readonly took: { readonly amount: number; readonly priced: boolean }[];
}

// Its dollars, and the rate for each call without a price and for what it spent in another currency.
// Without a rate it is the price of the run only when all of it has one, in the currency of the ceiling.
const taken = (cost: Cost, rate: number | null): Going['took'][number] => {
  const without = cost.unpriced + (cost.euros === null ? 0 : 1);
  const amount = (cost.dollars ?? 0) + (rate ?? 0) * without;

  return {
    amount,
    priced:
      amount > 0 &&
      (rate !== null || (without === 0 && cost.harness === undefined)),
  };
};

// The runs that each look starts, by the rule alone: the tasks of each replay in their order.
const startsOwed = ({
  replays,
  costs,
  hostSlots,
  ends,
}: History): readonly string[] => {
  const all: readonly Going[] = REPLAYS[replays].map((each) => ({
    asked: each,
    next: 0,
    out: [],
    took: [],
  }));
  const half =
    hostSlots === null
      ? 2
      : Math.min(10, Math.max(2, Math.floor(hostSlots / 2)));
  const outOf = (some: readonly Going[]): number =>
    some.reduce((sum, { out }) => sum + out.length, 0);
  const isPriced = ({ took }: Going): boolean =>
    took.some((each) => each.priced);
  // Not one more than the ceiling pays, were each of those out as dear as those that ended share what all of them took:
  // the priced ones alone, where no rate stands in for a price and one is priced.
  const isPaidFor = (going: Going): boolean => {
    const { took, asked: its, out } = going;
    const spent = took.reduce((sum, each) => sum + each.amount, 0);
    const sharing =
      its.rate === null && isPriced(going)
        ? took.filter((each) => each.priced).length
        : took.length;

    return (
      sharing === 0 || spent + (spent * (out.length + 1)) / sharing <= CEILING
    );
  };
  const told: string[] = [];

  for (let look = 0; look < 3 * TASKS * all.length; look += 1) {
    const started: string[] = [];
    // The teams with a replay that goes on, that of the first of them first: one that its ceiling pays no other run of is over.
    const teams = new Set(
      all
        .filter(
          (each) =>
            each.next < TASKS && (each.out.length > 0 || isPaidFor(each)),
        )
        .map((each) => each.asked.team),
    );

    for (const team of teams) {
      const mine = all.filter((each) => each.asked.team === team);

      for (const ofSearch of [false, true]) {
        const pool = mine
          .filter((each) => each.asked.ofSearch === ofSearch)
          .sort((one, other) => one.asked.started - other.asked.started);
        const theirs = all.filter(
          (each) => each.asked.team !== team && !each.asked.ofSearch,
        );
        const most = ofSearch ? SEARCH_RUNS : Math.max(2, half - outOf(theirs));

        for (const each of pool) {
          while (
            each.next < TASKS &&
            outOf(pool) < most &&
            (ofSearch || isPriced(each) || each.out.length < 2) &&
            isPaidFor(each)
          ) {
            started.push(`${each.asked.id}${each.next}`);
            each.out.push(each.next);
            each.next += 1;
          }
        }
      }
    }
    told.push(started.sort().join(' '));
    for (const each of all) {
      for (const task of ended(each.out, ends, look)) {
        each.out = each.out.filter((other) => other !== task);
        each.took.push(taken(costOf(costs, task), each.asked.rate));
      }
    }
  }

  return told.filter((each) => each !== '');
};

oracleProperty({
  id: 'replay-runs-at-once',
  law: {
    statement:
      'The replays of a team outside a search have at most half the runner slots of the workspace out at once, no more than 10, less what those of other teams have out, and always 2. When the hosts do not say how many slots they have, it is 2. A replay outside a search has at most 2 runs out until one of its runs is priced: until a run ended that cost money, all of it in the currency of the ceiling. A run that spent nothing, money of another currency, something that nobody could price, or priced tool calls beside a harness that says 0 or nothing does not lift that, unless the replay charges a rate for it. One priced run lifts it for good. A search has as many as its own setting says, whatever the hosts have. No replay starts a run that its ceiling could not pay, were every run that is out as dear as the ones that ended, where the priced ones among them share what all of them cost if it charges no rate. Within that, what can start starts, the replay that began first going first.',
    authority:
      "replay-dispatch.ts, at REPLAY_RUNS_AT_ONCE, replayRunsAtOnce, teamReplayRunsAtOnce and offeredTo; replay.aggregate.ts, at hasPricedRun and fitsAnotherRun; replay-dispatch.spec.ts: 'runs 2 at once when no host reports its slots, and before any of its runs is priced', 'still runs 2 at once after runs that nobody could price, however many, until one is priced', 'takes only what other teams’ calibrations leave of the workspace’s half', 'still keeps a replay’s runs in flight within its ceiling, at the mean cost of its runs so far'.",
    limits:
      'Up to three replays of 14 tasks that begin together, one server, and runs that end between two looks. Two servers that look for two teams at the very same moment do not see what the other starts, and are not here. A run that costs more than those before it can still pass the ceiling: the rule goes by their mean. Runs without a price take nothing of a ceiling without a rate, however many end. A run that its runner’s usage limit stopped, and that runs again, is in replay-runs-never-more. What the judging takes of a ceiling is in replay-judged-ceilings.',
  },
  owns: [
    'src/contexts/replays/domain/services/replay-dispatch.ts#dispatchedInTurn',
    'src/contexts/replays/domain/services/replay-dispatch.ts#teamReplayRunsAtOnce',
    'src/contexts/replays/domain/services/replay-dispatch.ts#replayRunsAtOnce',
    'src/contexts/replays/domain/services/replay-dispatch.ts#freeSlotsAmong',
    'src/contexts/replays/domain/aggregates/replay.aggregate.ts#Replay.reserving',
    'src/contexts/replays/domain/aggregates/replay.aggregate.ts#Replay.hasPricedRun',
    'src/contexts/replays/application/services/dispatch-replay-runs.service.ts#DispatchReplayRuns.processDue',
  ],
  histories,
  label: ({ replays, costs, hostSlots, ends }) =>
    `${replays}, ${costs}, ${hostSlots ?? 'unknown'} slots, ${ends}`,
  model: (history) => ({ starts: startsOwed(history) }),
  driver: noting(async (history: History, observe) => {
    const { replays, costs, hostSlots, ends } = history;
    const its: readonly Asked[] = REPLAYS[replays];
    const shared = new SharedReplayRuns(
      its.map((each) => {
        const replay = Replay.start({
          judge: A_TEAM_JUDGE,
          id: ReplayId.of(`replay_${each.id}`),
          set: aSet(TASKS, `set_${each.id}`, {
            ...STATION,
            teamId: TeamId.of(each.team),
          }).snapshot,
          candidate: candidateOf('searched').asReplayed,
          baseline: false,
          ceiling: Money.ceiling(CEILING, 'USD'),
          at: later(each.started),
          by: BY,
          ...(each.ofSearch ? { searchId: SEARCH_ID } : {}),
          ...(each.rate === null
            ? {}
            : { unpricedRate: Money.of(each.rate, 'USD') }),
        });

        replay.pullEvents();

        return replay;
      }),
      candidateOf('searched'),
    );
    const told: string[] = [];
    // The runs of each replay that are out, in the order they started.
    const out = new Map<string, { run: string; task: number }[]>();
    const known = new Set<string>();

    shared.hostCapacity = hostSlots;
    // A runner has each run at once, so that the ceiling lets it end.
    shared.quickRunners = true;
    shared.now = later(10);
    await shared.memory.searchRepository.add(
      aSearch({
        id: SEARCH_ID.value,
        budget: aBudget({ concurrency: SEARCH_RUNS }),
      }),
    );

    for (let look = 0; look < 3 * TASKS * its.length; look += 1) {
      const started: string[] = [];

      await shared.turn();
      for (const { id } of its) {
        const mine = out.get(id) ?? [];

        for (const { run } of shared.found(`replay_${id}`)?.occupying ?? []) {
          if (run && !known.has(run.value) && shared.runs.has(run.value)) {
            const task = Number(
              shared.originals.get(run.value)?.replace('original_', ''),
            );

            known.add(run.value);
            mine.push({ run: run.value, task });
            started.push(`${id}${task}`);
          }
        }
        out.set(id, mine);
      }
      told.push(started.sort().join(' '));
      for (const [id, mine] of out) {
        const over = ended(mine, ends, look);

        for (const { run, task } of over) {
          shared.ends(run, measuresOfCost(costOf(costs, task)));
        }
        out.set(
          id,
          mine.filter((each) => !over.includes(each)),
        );
      }
    }

    observe(
      'starts',
      told.filter((each) => each !== ''),
    );
    observe(
      'paid',
      [...shared.runs.keys()].every((run) => known.has(run)),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no failure', seen(observations, 'error'), null) ??
    differs(
      'starts',
      'as many runs start as there is room for',
      seen(observations, 'starts'),
      expected.starts,
    ) ??
    differs(
      'paid',
      'every run that is paid is one of a replay',
      seen(observations, 'paid'),
      true,
    ) ??
    pass,
  calibrations: [
    {
      name: 'a run too many',
      law: 'as many runs start as there is room for',
      history: { enumerated: 0 },
      corrupt: saying('starts', ['a0 a1 a2']),
    },
    {
      name: 'a run of nobody',
      law: 'every run that is paid is one of a replay',
      history: { enumerated: 0 },
      corrupt: saying('paid', false),
    },
  ],
});
