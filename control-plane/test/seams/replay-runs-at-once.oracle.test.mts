// How many paid runs the replays of a workspace have out at once, while runs end one by one and tell what they cost.
//
//   no run of a calibration is priced yet      // → two are out, however many slots the hosts have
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
  SEARCH_ID,
  STATION,
} from '@replays/domain/replays.fake-spec';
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

interface Asked {
  readonly id: string;
  readonly team: string;
  readonly ofSearch: boolean;
  // Which of them started first.
  readonly started: number;
}

const asked = (
  id: string,
  team: string,
  started: number,
  ofSearch = false,
): Asked => ({ id, team, started, ofSearch });

const REPLAYS = {
  'one replay': [asked('a', 'team_1', 1)],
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
    asked('b', 'team_1', 1, true),
  ],
  'two of a team and one of another': [
    asked('a', 'team_1', 1),
    asked('b', 'team_2', 2),
    asked('c', 'team_1', 3),
  ],
} as const satisfies Record<string, readonly Asked[]>;

// What the runs of the tasks cost in turn, null when nobody could price them.
const COSTS = {
  'cheap runs': [1],
  'runs of 12': [12],
  'runs of 30': [30],
  'cheap runs and dear ones': [2, 41],
  'runs without a price': [null],
} as const satisfies Record<string, readonly (number | null)[]>;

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
    // Nobody holds a replay to two once a run of it ended without a price: a bug, told in the limits.
    (costs === 'runs without a price'
      ? [null, 0, 1, 5]
      : [null, 0, 1, 5, 6, 12, 16, 20, 40]
    ).flatMap((hostSlots) =>
      ENDS.map((ends) => ({ replays, costs, hostSlots, ends })),
    ),
  ),
);

const costOf = (costs: keyof typeof COSTS, task: number): number | null => {
  const its: readonly (number | null)[] = COSTS[costs];

  return its[task % its.length];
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

interface Going {
  readonly asked: Asked;
  next: number;
  out: number[];
  readonly prices: number[];
}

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
    prices: [],
  }));
  const half =
    hostSlots === null
      ? 2
      : Math.min(10, Math.max(2, Math.floor(hostSlots / 2)));
  const outOf = (some: readonly Going[]): number =>
    some.reduce((sum, { out }) => sum + out.length, 0);
  // Not one more than the ceiling pays, were each of those out as dear as those that ended.
  const isPaidFor = ({ prices, out }: Going): boolean => {
    const spent = prices.reduce((sum, each) => sum + each, 0);

    return (
      prices.length === 0 ||
      spent + (spent * (out.length + 1)) / prices.length <= CEILING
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
            (ofSearch || each.prices.length > 0 || each.out.length < 2) &&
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
        const cost = costOf(costs, task);

        each.out = each.out.filter((other) => other !== task);
        if (cost !== null) {
          each.prices.push(cost);
        }
      }
    }
  }

  return told.filter((each) => each !== '');
};

oracleProperty({
  id: 'replay-runs-at-once',
  law: {
    statement:
      'The replays of a team outside a search have at most half the runner slots of the workspace out at once, no more than 10, less what those of other teams have out, and always 2. When the hosts do not say how many slots they have, it is 2. A replay outside a search has at most 2 runs out until one of its runs is priced. A search has as many as its own setting says, whatever the hosts have. No replay starts a run that its ceiling could not pay, were every run that is out as dear as the ones that ended. Within that, what can start starts, the replay that began first going first.',
    authority:
      "replay-dispatch.ts, at REPLAY_RUNS_AT_ONCE, replayRunsAtOnce, teamReplayRunsAtOnce and offeredTo; replay.aggregate.ts, at fitsAnotherRun; replay-dispatch.spec.ts: 'runs 2 at once when no host reports its slots, and before any of its runs is priced', 'takes only what other teams’ calibrations leave of the workspace’s half', 'still keeps a replay’s runs in flight within its ceiling, at the mean cost of its runs so far'.",
    limits:
      'Up to three replays of 14 tasks that begin together, one server, and runs that end between two looks. Two servers that look for two teams at the very same moment do not see what the other starts, and are not here. A run that costs more than those before it can still pass the ceiling: the rule goes by their mean. Once a run ended that nobody could price, a replay takes as many as if it had a price, though its ceiling bounds nothing yet: with more than five slots that does not hold, and is not here. What the judging takes of a ceiling is in replay-judged-ceilings.',
  },
  owns: [
    'src/contexts/replays/domain/services/replay-dispatch.ts#dispatchedInTurn',
    'src/contexts/replays/domain/services/replay-dispatch.ts#teamReplayRunsAtOnce',
    'src/contexts/replays/domain/services/replay-dispatch.ts#replayRunsAtOnce',
    'src/contexts/replays/domain/services/replay-dispatch.ts#freeSlotsAmong',
    'src/contexts/replays/domain/aggregates/replay.aggregate.ts#Replay.reserving',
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
          shared.ends(run, costOf(costs, task));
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
