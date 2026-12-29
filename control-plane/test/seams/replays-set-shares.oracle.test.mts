// How a station's replay set shares its 30 places among runs people accepted, sent back and so on, over months.
//
//   30 accepted runs, 3 are sent back  // → the 3 oldest accepted ones make room
import type { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import { NOW } from '@replays/domain/replays.fake-spec';
import type { OriginalOutcome } from '@replays/domain/services/composition';
import { refreshOf } from '@replays/domain/services/replay-set-refresh';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import {
  aSetWith,
  DAY_MS,
  entryOf,
  heldBy,
  newestFirst,
  referencesOf,
  replayable,
} from './replay-set-runs';

const DAYS_KEPT = 90;
const PLACES = 30;

interface Run {
  readonly name: string;
  readonly endedAt: number;
  // Null where nobody knows how it turned out.
  readonly outcome: Exclude<OriginalOutcome, 'other'> | null;
}

const STARTS = {
  'nothing held': [],
  'accepted ones only': [['accepted', 30]],
  'as many accepted as sent back': [
    ['accepted', 15],
    ['sent-back', 15],
  ],
  'mostly sent back': [
    ['sent-back', 20],
    ['accepted', 6],
    ['failed', 4],
  ],
  'some nobody knows of': [
    [null, 14],
    ['failed', 10],
    ['asked', 5],
  ],
} as const satisfies Record<
  string,
  readonly (readonly [Run['outcome'], number])[]
>;

type Start = keyof typeof STARTS;

const HAPPENINGS = {
  '4 accepted runs end': ['accepted', 4],
  '3 runs are sent back': ['sent-back', 3],
  '2 runs ask': ['asked', 2],
  '12 runs fail': ['failed', 12],
  '6 runs end that nobody knows of': [null, 6],
  'a person drops the newest run': null,
  'the changes of the accepted runs held are pinned again': null,
  'the oldest 5 runs held turn out to be sent back': null,
  'a month passes': null,
} as const satisfies Record<string, readonly [Run['outcome'], number] | null>;

type Happening = keyof typeof HAPPENINGS;

const isHappening = (each: string): each is Happening => each in HAPPENINGS;
const isStart = (each: string): each is Start => each in STARTS;

interface History {
  readonly start: Start;
  readonly happenings: readonly Happening[];
}

// One refresh: what it had to choose from, and what the set held after it.
interface Refresh {
  readonly at: number;
  readonly runs: readonly Run[];
  readonly dropped: readonly string[];
  readonly repinned: readonly string[];
  readonly before: readonly string[];
  readonly after: readonly string[];
  // After one more refresh at the same time.
  readonly again: readonly string[];
}

// Runs of every outcome in turn, one every other day, the newest a day old.
const startOf = (start: Start): readonly Run[] => {
  const left = STARTS[start].map(([outcome, count]) => ({ outcome, count }));
  const runs: Run[] = [];

  while (left.some((each) => each.count > 0)) {
    for (const each of left.filter(({ count }) => count > 0)) {
      each.count -= 1;
      runs.push({
        name: `start_${runs.length}`,
        endedAt: NOW.getTime() - (runs.length * 2 + 1) * DAY_MS,
        outcome: each.outcome,
      });
    }
  }

  return runs;
};

// The counts of outcomes, as even as they can be with so many runs of each to have and to keep.
const evenest = (
  bounds: readonly { readonly least: number; readonly most: number }[],
  places: number,
): readonly number[] => {
  const counts = bounds.map((each) => each.least);

  for (
    let left = places - counts.reduce((sum, each) => sum + each, 0);
    left > 0;
    left -= 1
  ) {
    const open = counts.filter((each, at) => each < bounds[at].most);
    const lowest = counts.findIndex(
      (each, at) => each < bounds[at].most && each === Math.min(...open),
    );

    counts[lowest] += 1;
  }

  return [...counts].sort((one, other) => one - other);
};

const byAge = (runs: readonly Run[]): readonly Run[] =>
  [...runs].sort((one, other) => one.endedAt - other.endedAt);

const endedRun = ({ name, endedAt }: Run) => ({
  name,
  endedAt: new Date(endedAt),
});

// What is wrong with a refresh.
const wrongsOf = (refresh: Refresh): readonly string[] => {
  const named = (names: readonly string[]): readonly Run[] =>
    refresh.runs.filter((each) => names.includes(each.name));
  const allowed = refresh.runs.filter(
    (each) =>
      !refresh.dropped.includes(each.name) &&
      refresh.at - each.endedAt <= DAYS_KEPT * DAY_MS,
  );
  const stays = allowed.filter((each) => refresh.before.includes(each.name));
  const free = allowed.filter((each) => !refresh.before.includes(each.name));
  const after = named(refresh.after);
  const places = Math.min(PLACES, allowed.length);
  const wrongs: string[] = [];
  const outcomes = [...new Set(allowed.map((each) => each.outcome))];
  const bounds = outcomes.map((outcome) => ({
    least: stays.filter(
      (each) =>
        each.outcome === outcome && refresh.repinned.includes(each.name),
    ).length,
    // One whose outcome nobody knows evens nothing out: it comes in only for a place no other run can fill.
    most:
      outcome === null
        ? Math.max(
            stays.filter((each) => each.outcome === null).length,
            places - allowed.filter((each) => each.outcome !== null).length,
          )
        : allowed.filter((each) => each.outcome === outcome).length,
  }));
  const counts = outcomes
    .map((outcome) => after.filter((each) => each.outcome === outcome).length)
    .sort((one, other) => one - other);

  if (refresh.after.length !== places || after.length !== places) {
    wrongs.push(`${refresh.after.length} held, not ${places}`);
  }
  if (after.some((each) => !allowed.includes(each))) {
    wrongs.push('one it may not hold');
  }
  if (String(counts) !== String(evenest(bounds, places))) {
    wrongs.push(
      `shared as ${String(counts)}, not ${String(evenest(bounds, places))}`,
    );
  }

  for (const outcome of outcomes) {
    const came = byAge(
      free.filter((each) => each.outcome === outcome && after.includes(each)),
    );
    const left = byAge(
      stays.filter((each) => each.outcome === outcome && !after.includes(each)),
    );
    const newest = byAge(free.filter((each) => each.outcome === outcome));
    const oldest = byAge(
      stays.filter(
        (each) =>
          each.outcome === outcome && !refresh.repinned.includes(each.name),
      ),
    );

    if (
      came.some((each, at) => each !== newest[newest.length - came.length + at])
    ) {
      wrongs.push(`${outcome}: took in an older run`);
    }
    if (left.some((each, at) => each !== oldest[at])) {
      wrongs.push(`${outcome}: gave up a newer run`);
    }
    if (came.length > 0 && left.length > 0) {
      wrongs.push(`${outcome}: gave up a run for one alike`);
    }
  }

  if (String(refresh.again) !== String(refresh.after)) {
    wrongs.push('a refresh right after changes it again');
  }

  return wrongs;
};

oracleProperty({
  id: 'replays-set-shares',
  law: {
    statement:
      'Each plain refresh fills all 30 places while there are runs for them, and shares them as evenly among the outcomes as the runs allow. Of an outcome that grows the newest runs come in, of one that shrinks the oldest go, and none goes for one alike. A run whose outcome nobody knows comes in only for a place no other can fill. A run that is pinned again stays, and counts. A refresh right after changes nothing.',
    authority:
      "replay-set-refresh.ts, at tradedFor: 'A full set gives up its oldest runs of its most common outcome for the newest runs it lacks of a short one, even if older than those given up, while that evens the set out, so runs people send back still reach a set full of accepted ones. Re-pinned and added runs count towards the balance but are never given up.' At filled: 'Fills the room with runs of the shortest outcomes; where none is short, with the newest run whose outcome is known, and only then with one nobody knows the outcome of.' replay-set-refresh.spec.ts: 'evens out how the runs of the set turned out, accepted ones first', 'stops giving up runs once that would no longer even the set out'.",
    limits:
      'Which of two outcomes gets the last place, where both are as even, is in plain tests. What a search for a pattern takes in is in replays-pattern-room.',
  },
  owns: [
    'src/contexts/replays/domain/services/replay-set-refresh.ts#refreshOf',
    'src/contexts/replays/domain/services/replay-set-refresh.ts#filled',
    'src/contexts/replays/domain/services/replay-set-refresh.ts#tradedFor',
    'src/contexts/replays/domain/services/replay-set-refresh.ts#oldestOfCommonest',
    'src/contexts/replays/domain/services/balancing-picks.ts#balancingPicks',
  ],
  histories: Object.keys(STARTS)
    .filter(isStart)
    .flatMap((start) =>
      sequences(Object.keys(HAPPENINGS).filter(isHappening), 3).map(
        (happenings): History => ({ start, happenings }),
      ),
    ),
  label: ({ start, happenings }) => [start, ...happenings].join('; '),
  resolve: (history: History) => history,
  // No refresh has anything wrong with it.
  model: ({ happenings }) => happenings.map(() => []),
  driver: noting(({ start, happenings }, observe) => {
    let runs = startOf(start);
    let at = NOW.getTime();
    let set = aSetWith(
      runs.map((each) => {
        const ended = endedRun(each);

        return entryOf(ended, ended.endedAt);
      }),
      NOW,
    );
    const dropped: string[] = [];

    const refreshed = (
      held: ReplaySet,
      repinned: readonly string[],
    ): ReplaySet => {
      const names = runs.map((each) => each.name);
      const recent = newestFirst(runs.map(endedRun)).map((each) =>
        replayable(each),
      );

      return held.refresh(
        refreshOf(
          held,
          { recent, held: recent },
          {
            outcomes: new Map(
              runs.flatMap(({ name, outcome }) =>
                outcome ? [[name, outcome] as const] : [],
              ),
            ),
            references: referencesOf(names),
            firstRuns: new Set(names),
            unresolved: new Set(repinned),
          },
          new Date(at),
        ),
        new Date(at),
        SetUsers.none(),
      );
    };

    observe(
      'refreshes',
      happenings.map((happening): Refresh => {
        const ended = HAPPENINGS[happening];
        const held = byAge(
          runs.filter((each) => heldBy(set).includes(each.name)),
        );
        let repinned: readonly string[] = [];

        at += (happening === 'a month passes' ? 30 : 7) * DAY_MS;

        if (ended) {
          const [outcome, count] = ended;

          runs = [
            ...runs,
            ...Array.from({ length: count }, (_, each): Run => ({
              name: `run_${runs.length + each}`,
              endedAt: at - (each + 1) * 60_000,
              outcome,
            })),
          ];
        } else if (happening === 'a person drops the newest run') {
          for (const newest of held.slice(-1)) {
            set = set.drop(
              RunId.of(newest.name),
              new Date(at),
              SetUsers.none(),
            );
            dropped.push(newest.name);
          }
        } else if (
          happening === 'the changes of the accepted runs held are pinned again'
        ) {
          repinned = held
            .filter((each) => each.outcome === 'accepted')
            .map((each) => each.name);
        } else if (
          happening === 'the oldest 5 runs held turn out to be sent back'
        ) {
          const back = held.slice(0, 5);

          runs = runs.map((each) =>
            back.includes(each) ? { ...each, outcome: 'sent-back' } : each,
          );
        }

        const before = heldBy(set);

        set = refreshed(set, repinned);

        return {
          at,
          runs,
          dropped: [...dropped],
          repinned,
          before,
          after: heldBy(set),
          again: heldBy(refreshed(set, [])),
        };
      }),
    );
  }),
  check: (_history, observations, expected): Verdict => {
    const refreshes = seen(observations, 'refreshes');

    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      differs(
        'refreshes',
        'the places are shared evenly',
        Array.isArray(refreshes)
          ? refreshes.map((each: Refresh) => wrongsOf(each))
          : null,
        expected,
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it gives up its newest run for nothing',
      law: 'the places are shared evenly',
      history: { enumerated: 1 },
      corrupt: (trace) =>
        trace.map((each) =>
          each.checkpoint === 'refreshes' && Array.isArray(each.value)
            ? {
                ...each,
                value: each.value.map((refresh: Refresh) => ({
                  ...refresh,
                  after: refresh.after.slice(1),
                })),
              }
            : each,
        ),
    },
  ],
});
