// Which runs leave a full replay set for those of a pattern a search asks about.
//
//   the plain refresh would add two others          // → those stay out first
//   then the set holds more accepted than sent back // → its oldest accepted run goes
import { NOW } from '@replays/domain/replays.fake-spec';
import type { OriginalOutcome } from '@replays/domain/services/composition';
import { withPatternTasks } from '@replays/domain/services/pattern-set-refresh';
import { refreshOf } from '@replays/domain/services/replay-set-refresh';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  aSetWith,
  DAY_MS,
  entryOf,
  heldBy,
  MINUTE_MS,
  newestFirst,
  referencesOf,
  replayable,
  taskOf,
} from './replay-set-runs';

type Outcome = Extract<OriginalOutcome, 'accepted' | 'sent-back' | 'failed'>;

// The most common outcome first.
const SHARES = {
  '30 accepted': [['accepted', 30]],
  '15 accepted, 15 sent back': [
    ['accepted', 15],
    ['sent-back', 15],
  ],
  '16 sent back, 14 accepted': [
    ['sent-back', 16],
    ['accepted', 14],
  ],
  '12 accepted, 11 sent back, 7 failed': [
    ['accepted', 12],
    ['sent-back', 11],
    ['failed', 7],
  ],
} as const satisfies Record<string, readonly (readonly [Outcome, number])[]>;

type Share = keyof typeof SHARES;

const TAKEN_IN = [
  'all long ago',
  'the oldest 4 a moment under 15 minutes ago',
  'the oldest 4 exactly 15 minutes ago',
  'all in one fill a minute ago',
  'the oldest 4 one minute ago, the rest two',
] as const;

const HELD = [
  'nothing special',
  'the oldest 2 pinned again',
  'one of the pattern’s pinned again',
  'one of the pattern’s the oldest',
] as const;

interface History {
  readonly share: Share;
  readonly takenIn: (typeof TAKEN_IN)[number];
  // What is special about the runs held: some are pinned to another change by the same refresh, or are the pattern's.
  readonly held: (typeof HELD)[number];
  readonly free: number;
  // Newer runs of the most common outcome, that the plain refresh would add.
  readonly waiting: number;
  readonly pattern: number;
  readonly outcome: Outcome;
  // The newest of the pattern's is recent enough for the plain refresh to see it.
  readonly alsoRecent: boolean;
}

interface Held {
  readonly name: string;
  readonly outcome: Outcome;
  readonly daysAgo: number;
  readonly takenInMsAgo: number;
  readonly repinned: boolean;
}

const OF_PATTERN = 'pattern_held';
const LAST_MONTH_MS = 30 * DAY_MS;

// Whether the set holds a run of the pattern already.
const holdsOne = (held: History['held']): boolean =>
  held === 'one of the pattern’s pinned again' ||
  held === 'one of the pattern’s the oldest';

const takenInMsAgo = (
  takenIn: History['takenIn'],
  isOldest: boolean,
): number => {
  switch (takenIn) {
    case 'all long ago':
      return LAST_MONTH_MS;
    case 'the oldest 4 a moment under 15 minutes ago':
      return isOldest ? 15 * MINUTE_MS - 1 : LAST_MONTH_MS;
    case 'the oldest 4 exactly 15 minutes ago':
      return isOldest ? 15 * MINUTE_MS : LAST_MONTH_MS;
    case 'all in one fill a minute ago':
      return MINUTE_MS;
    case 'the oldest 4 one minute ago, the rest two':
      return isOldest ? MINUTE_MS : 2 * MINUTE_MS;
  }
};

// The runs held of no pattern, the oldest first: every outcome in turn.
const othersOf = ({ share, takenIn, held, free }: History): readonly Held[] => {
  const left = SHARES[share].map(([outcome, count]) => ({ outcome, count }));
  const outcomes: Outcome[] = [];

  // Places are free as the newest of the most common outcome are missing, and the pattern's own takes one.
  left[0].count -= free + (holdsOne(held) ? 1 : 0);

  while (left.some((each) => each.count > 0)) {
    for (const each of left.filter(({ count }) => count > 0)) {
      each.count -= 1;
      outcomes.push(each.outcome);
    }
  }

  return outcomes.map((outcome, at) => ({
    name: `held_${at}`,
    outcome,
    daysAgo: 60 - at,
    takenInMsAgo: takenInMsAgo(takenIn, at < 4),
    repinned: held === 'the oldest 2 pinned again' && at < 2,
  }));
};

const names = (prefix: string, count: number): readonly string[] =>
  Array.from({ length: count }, (_, at) => `${prefix}_${at}`);

// Every way to split a number over so many parts.
const splits = (total: number, parts: number): (readonly number[])[] =>
  parts === 1
    ? [[total]]
    : Array.from({ length: total + 1 }, (_, first) =>
        splits(total - first, parts - 1).map((rest) => [first, ...rest]),
      ).flat();

const sum = (values: readonly number[]): number =>
  values.reduce((total, each) => total + each, 0);

oracleProperty({
  id: 'replays-pattern-room',
  law: {
    statement:
      'In a full set, a search’s pattern takes its room first from other runs the same refresh would add, the one it chose last first, and only then from other tasks’ runs in the set. Those leave the set as evenly shared as they can, the oldest first. Runs the set took in under 15 minutes ago do not go, unless it took in every other task’s run that may go at one time. A run that is pinned to another change by the same refresh is one the set holds, not one it would add, and never goes.',
    authority:
      "pattern-set-refresh.ts, at withPatternTasks: 'It makes room by leaving out runs the refresh would add for other tasks, then the other tasks' entries a full set gives up first: the oldest of the outcome it holds most of' and 'It never takes room from a run the set took in lately, which may be another pattern's', and at givable: 'those the set has held a while. Where it holds none that long, all the runs of a set it filled in one go'. replay-set-refresh.ts, at tradedFor: 'Re-pinned and added runs count towards the balance but are never given up.'",
    limits:
      'The pattern has at most four new runs, newer than any the set holds, so a plain refresh gives none of them up: that fewer come in where it would is in replays-pattern-sets. The waiting runs are all of one outcome.',
  },
  owns: [
    'src/contexts/replays/domain/services/pattern-set-refresh.ts#withPatternTasks',
    'src/contexts/replays/domain/services/pattern-set-refresh.ts#withPicks',
    'src/contexts/replays/domain/services/pattern-set-refresh.ts#givable',
    'src/contexts/replays/domain/services/replay-set-refresh.ts#oldestOfCommonest',
  ],
  histories: (
    [
      '30 accepted',
      '15 accepted, 15 sent back',
      '16 sent back, 14 accepted',
      '12 accepted, 11 sent back, 7 failed',
    ] as const
  ).flatMap((share) =>
    TAKEN_IN.flatMap((takenIn) =>
      HELD.flatMap((held) =>
        [0, 1, 2].flatMap((free) =>
          [0, 1, 3].flatMap((waiting) =>
            [1, 2, 4].flatMap((pattern) =>
              (['accepted', 'sent-back'] as const).flatMap((outcome) =>
                // Of a rarer outcome, the plain refresh would make room for it itself.
                (outcome === SHARES[share][0][0] ? [false, true] : [false]).map(
                  (alsoRecent): History => ({
                    share,
                    takenIn,
                    held,
                    free,
                    waiting,
                    pattern,
                    outcome,
                    alsoRecent,
                  }),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  ),
  label: ({
    share,
    takenIn,
    held,
    free,
    waiting,
    pattern,
    outcome,
    alsoRecent,
  }) =>
    `${share}, ${free} of them missing; taken in: ${takenIn}; held: ${held}; ${waiting} waiting; ${pattern} of the pattern, ${outcome}${alsoRecent ? ', one of them recent' : ''}`,
  resolve: (history: History) => history,
  model: (history) => {
    const others = othersOf(history);
    const ofPattern = holdsOne(history.held);
    const [commonest] = SHARES[history.share][0];
    // The plain refresh fills the free places, newest first.
    const added = Math.min(history.free, history.waiting);
    const unfilled = history.free - added;
    const leftOut = Math.min(added, Math.max(0, history.pattern - unfilled));
    const staysPut = others.filter((each) => !each.repinned);
    const settled = staysPut.filter(
      (each) => each.takenInMsAgo >= 15 * MINUTE_MS,
    );
    const filledInOneGo = staysPut.every(
      (each) => each.takenInMsAgo === staysPut[0].takenInMsAgo,
    );
    const mayGo = filledInOneGo ? staysPut : settled;
    const leaving = Math.min(
      Math.max(0, history.pattern - unfilled - leftOut),
      mayGo.length,
    );
    const all: readonly Outcome[] = ['accepted', 'sent-back', 'failed'];
    const countOf = (outcome: Outcome): number =>
      others.filter((each) => each.outcome === outcome).length +
      (outcome === commonest ? added - leftOut + (ofPattern ? 1 : 0) : 0) +
      (outcome === history.outcome ? history.pattern : 0);
    // Of every way for so many to go, the oldest of each outcome: the most even one, then the one with the oldest runs.
    const ways = splits(leaving, all.length)
      .map((counts) => ({
        going: counts.flatMap((count, at) =>
          mayGo.filter((each) => each.outcome === all[at]).slice(0, count),
        ),
        unevenness: sum(
          counts.map((count, at) => (countOf(all[at]) - count) ** 2),
        ),
      }))
      .filter((way) => way.going.length === leaving)
      .sort(
        (one, other) =>
          one.unevenness - other.unevenness ||
          sum(other.going.map((each) => each.daysAgo)) -
            sum(one.going.map((each) => each.daysAgo)),
      );

    return {
      gone: others
        .filter((each) => ways[0].going.includes(each))
        .map((each) => each.name),
      came: [
        ...names('waiting', added - leftOut),
        ...names('pattern', unfilled + leftOut + leaving).slice(
          0,
          history.pattern,
        ),
      ],
    };
  },
  driver: noting((history, observe) => {
    const others = othersOf(history);
    const ofPattern = holdsOne(history.held);
    const [commonest] = SHARES[history.share][0];
    const daysAgo = (days: number): Date =>
      new Date(NOW.getTime() - days * DAY_MS);
    const held = [
      ...others.map((each) => ({
        ...each,
        endedAt: daysAgo(each.daysAgo),
        takenInAt: new Date(NOW.getTime() - each.takenInMsAgo),
      })),
      ...(ofPattern
        ? [
            {
              name: OF_PATTERN,
              outcome: commonest,
              endedAt: daysAgo(
                history.held === 'one of the pattern’s the oldest' ? 80 : 20,
              ),
              takenInAt: daysAgo(20),
              repinned: history.held === 'one of the pattern’s pinned again',
            },
          ]
        : []),
    ];
    const waiting = names('waiting', history.waiting).map((name, at) => ({
      name,
      outcome: commonest,
      endedAt: daysAgo((at + 1) / 100),
    }));
    const pattern = names('pattern', history.pattern).map((name, at) => ({
      name,
      outcome: history.outcome,
      endedAt: daysAgo(1 + at / 100),
    }));
    const every = [...held, ...waiting, ...pattern];
    const known = every.map((each) => each.name);
    const originals = {
      outcomes: new Map<string, OriginalOutcome>(
        every.map((each) => [each.name, each.outcome]),
      ),
      references: referencesOf(known),
      firstRuns: new Set(known),
      unresolved: new Set(
        held.filter((each) => each.repinned).map((each) => each.name),
      ),
    };
    // A plain refresh does not look back as far as the pattern's search.
    const recent = newestFirst([
      ...held,
      ...waiting,
      ...(history.alsoRecent ? pattern.slice(0, 1) : []),
    ]).map((each) => replayable(each));
    const runs = {
      recent,
      held: held.map((each) => replayable(each)),
    };
    const set = aSetWith(
      // The set lists its runs in no order of age.
      [...held].reverse().map((each) => entryOf(each, each.takenInAt)),
      daysAgo(90),
    );
    const after = heldBy(
      set.refresh(
        withPatternTasks({
          set,
          changes: refreshOf(set, runs, originals, NOW),
          runs,
          newestFirst: newestFirst(every).map((each) => replayable(each)),
          tasks: [...pattern.map((each) => each.name), OF_PATTERN].map(taskOf),
          taskCaused: new Set(),
          originals,
          at: NOW,
        }),
        NOW,
        SetUsers.none(),
      ),
    );

    observe('set', {
      gone: held
        .filter((each) => !after.includes(each.name))
        .map((each) => each.name),
      came: after.filter((name) => !held.some((each) => each.name === name)),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'set',
      'the right runs make room',
      seen(observations, 'set'),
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
      name: 'nothing changes',
      law: 'the right runs make room',
      history: { enumerated: 0 },
      corrupt: saying('set', { gone: [], came: [] }),
    },
  ],
});
