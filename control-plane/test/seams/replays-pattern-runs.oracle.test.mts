// Which runs of a pattern's tasks a search for the pattern brings into the station's replay set.
//
//   the first run of a pattern's task, accepted, last month  // → comes in
//   a run a person dropped, or a later round                 // → never
import type {
  Replayable,
  ReplaySet,
} from '@replays/domain/aggregates/replay-set.aggregate';
import { NOW } from '@replays/domain/replays.fake-spec';
import { withPatternTasks } from '@replays/domain/services/pattern-set-refresh';
import { refreshOf } from '@replays/domain/services/replay-set-refresh';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import {
  aSetWith,
  DAY_MS,
  type EndedRun,
  entryOf,
  heldBy,
  newestFirst,
  referencesOf,
  replayable,
  taskOf,
} from './replay-set-runs';

const HALF_THE_SET = 15;
const HOUR_MS = 60 * 60 * 1_000;

const KINDS = [
  'accepted',
  'ended 90 days ago',
  'ended a moment before that',
  'a later round',
  'not accepted',
  'not replayable',
  'at another station',
  'at no station',
  'dropped by a person',
  'its task blamed',
  'of another task',
  'of no task',
] as const;

type Kind = (typeof KINDS)[number];

interface History {
  // How many of the pattern's tasks have a run in the set.
  readonly held: number;
  // How many more had one that is too old now.
  readonly tooOld: number;
  readonly runs: readonly Kind[];
}

const many = (count: number): readonly Kind[] =>
  Array.from({ length: count }, () => 'accepted');

const agoOf = (kind: Kind, at: number): number =>
  kind === 'ended 90 days ago'
    ? 90 * DAY_MS
    : kind === 'ended a moment before that'
      ? 90 * DAY_MS + 1
      : (30 * 24 + at) * HOUR_MS;

const nameOf = (at: number): string => `pattern_${at}`;
const OTHERS = ['other_0', 'other_1'];
const NEWCOMER = 'newcomer';

const heldNames = (count: number): readonly string[] =>
  Array.from({ length: count }, (_, at) => `held_${at}`);

oracleProperty({
  id: 'replays-pattern-runs',
  law: {
    statement:
      'A search for a pattern brings in the station’s first run of each of the pattern’s tasks the set lacks, newest first, when the plain refresh could take it too: its task has an accepted change and was not blamed, it can be replayed, it ended 90 days ago or less, and no person dropped it. It brings none in beyond half the set, counting those the set still holds. What the plain refresh takes in comes in as well. A plain refresh a day later keeps each of them that is not too old by then.',
    authority:
      "pattern-set-refresh.ts, at withPatternTasks: 'A refresh that also brings in a run of each of the pattern's tasks the set lacks, newest first, so its seed replays them', and at MOST_PATTERN_ENTRIES: 'A pattern's tasks take at most half the set'. pattern-set-refresh.spec.ts: 'brings in the station’s first run of a pattern task, not a later round of it (DOP-60)', 'never brings back a run a person dropped, though it is a pattern task’s newest run (R11 F6)', 'gives the pattern at most half the set'.",
    limits:
      'The set has room and every run was accepted as it was: who makes room is in replays-pattern-room. The runs ended before those a plain refresh picks from. A search picks from the 500 newest runs of the station: here it is given all.',
  },
  owns: [
    'src/contexts/replays/domain/services/pattern-set-refresh.ts#withPatternTasks',
    'src/contexts/replays/domain/services/pattern-set-refresh.ts#withPicks',
  ],
  histories: [
    ...sequences(KINDS, 3).map((runs): History => ({
      held: 1,
      tooOld: 0,
      runs,
    })),
    ...[0, 1, 2, 13, 14, 15, 16].flatMap((held) =>
      [1, 2, 13, 14, 15, 16, 17].flatMap((count) =>
        [0, 2].map((tooOld): History => ({ held, tooOld, runs: many(count) })),
      ),
    ),
  ],
  label: ({ held, tooOld, runs }) =>
    `${held} held, ${tooOld} more too old; ${runs.length > 3 ? `${runs.length} accepted` : runs.join(', ')}`,
  resolve: (history: History) => history,
  model: ({ held, runs }) => {
    const come = runs
      .map((kind, at) => ({ kind, name: nameOf(at) }))
      .filter(({ kind }) => kind === 'accepted' || kind === 'ended 90 days ago')
      // Those of last month before those of 90 days ago.
      .sort(
        (one, other) =>
          Number(one.kind !== 'accepted') - Number(other.kind !== 'accepted'),
      )
      .slice(0, Math.max(0, HALF_THE_SET - held));
    const plain = [...heldNames(held), ...OTHERS, NEWCOMER];

    return {
      now: [...plain, ...come.map((each) => each.name)],
      aDayLater: [
        ...plain,
        ...come
          .filter((each) => each.kind === 'accepted')
          .map((each) => each.name),
      ],
    };
  },
  driver: noting(({ held, tooOld, runs }, observe) => {
    const old = Array.from({ length: tooOld }, (_, at) => `old_${at}`);
    const before = [
      ...[...heldNames(held), ...OTHERS].map((name, at): EndedRun => ({
        name,
        endedAt: new Date(NOW.getTime() - (at + 2) * DAY_MS),
      })),
      ...old.map((name) => ({
        name,
        endedAt: new Date(NOW.getTime() - 91 * DAY_MS),
      })),
    ];
    const pattern = runs.map((kind, at) => ({
      kind,
      name: nameOf(at),
      endedAt: new Date(NOW.getTime() - agoOf(kind, at)),
    }));
    const wanted = [
      ...heldNames(held),
      ...old,
      ...pattern
        .filter((each) => each.kind !== 'of another task')
        .map((each) => each.name),
    ].map(taskOf);
    const taskCaused = new Set(
      pattern
        .filter((each) => each.kind === 'its task blamed')
        .map((each) => taskOf(each.name).value),
    );
    const stationRuns = {
      recent: [replayable({ name: NEWCOMER, endedAt: NOW })],
      held: before.map((each) => replayable(each)),
    };
    const known = [
      NEWCOMER,
      ...before.map((each) => each.name),
      ...pattern.map((each) => each.name),
    ];
    const without = (kind: Kind): readonly string[] =>
      known.filter(
        (name) =>
          !pattern.some((each) => each.kind === kind && each.name === name),
      );
    const originals = {
      outcomes: new Map(known.map((name) => [name, 'accepted' as const])),
      references: referencesOf(without('not accepted')),
      firstRuns: new Set(without('a later round')),
    };
    const dropped = pattern.filter(
      (each) => each.kind === 'dropped by a person',
    );
    const start = dropped.reduce<ReplaySet>(
      (set, each) => set.drop(RunId.of(each.name), NOW, SetUsers.none()),
      aSetWith(
        [...before, ...dropped].map((each) => entryOf(each, each.endedAt)),
        new Date(NOW.getTime() - 60 * DAY_MS),
      ),
    );
    const searched = start.refresh(
      withPatternTasks({
        set: start,
        changes: refreshOf(start, stationRuns, originals, NOW, taskCaused),
        runs: stationRuns,
        newestFirst: newestFirst(
          pattern.map((each): Replayable =>
            replayable(each, {
              ...(each.kind === 'not replayable'
                ? {
                    unreplayableReason: 'no-starting-point' as const,
                    reason: 'It never reported a starting point.',
                  }
                : {}),
              ...(each.kind === 'at another station'
                ? { stationId: StationId.of('station_elsewhere') }
                : {}),
              ...(each.kind === 'at no station' ? { stationId: null } : {}),
              ...(each.kind === 'of no task' ? { taskId: null } : {}),
            }),
          ),
        ),
        tasks: wanted,
        taskCaused,
        originals,
        at: NOW,
      }),
      NOW,
      SetUsers.none(),
    );
    const later = new Date(NOW.getTime() + DAY_MS);

    observe('held', {
      now: heldBy(searched),
      aDayLater: heldBy(
        searched.refresh(
          refreshOf(searched, stationRuns, originals, later, taskCaused),
          later,
          SetUsers.none(),
        ),
      ),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'held',
      'the pattern’s runs come in',
      seen(observations, 'held'),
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
      name: 'the set is empty',
      law: 'the pattern’s runs come in',
      history: { enumerated: 0 },
      corrupt: saying('held', { now: [], aDayLater: [] }),
    },
  ],
});
