// Which patterns become one because the same words were sorted into each of them.
//
//   the same words in patterns A and B, A seen first     // → B goes into A
//   the same, but B already waits for the team           // → A goes into B
//   the same, but both are being fixed                   // → both stay
//   the words name A in one place, A and B in another    // → both stay: they agree on A
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { twinFoldsOf } from '@maintenance/domain/services/correction-twins';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- Three corrections, each sorted into one or two of three patterns ----

// The first in the list is not the first by name.
const KEYS = ['no-test', 'left-out-test', 'missing-test'] as const;

type Key = (typeof KEYS)[number];

const SORTED: readonly (readonly Key[])[] = [
  ['no-test'],
  ['left-out-test'],
  ['missing-test'],
  ['no-test', 'left-out-test'],
  ['no-test', 'missing-test'],
  ['left-out-test', 'missing-test'],
];

const STAGES = ['watching', 'waits for the team', 'being fixed'] as const;

type Stage = (typeof STAGES)[number];

const SAY = [
  'all say the same words',
  'the last says other words',
  'all say the same few words',
] as const;

interface History {
  // By correction, the first said first.
  readonly sorted: readonly (readonly Key[])[];
  readonly say: (typeof SAY)[number];
  // By pattern, in the order of KEYS.
  readonly stages: readonly Stage[];
}

const allOf = <T extends string | readonly string[]>(
  items: readonly T[],
): readonly (readonly T[])[] =>
  items.flatMap((a) => items.flatMap((b) => items.map((c) => [a, b, c])));

const HISTORIES: readonly History[] = allOf(SORTED).flatMap((sorted) =>
  SAY.flatMap((say) =>
    allOf(STAGES).map((stages) => ({ sorted, say, stages })),
  ),
);

// ---- The model ----

const ALIKE: Readonly<Record<History['say'], readonly number[]>> = {
  'all say the same words': [0, 1, 2],
  'the last says other words': [0, 1],
  'all say the same few words': [],
};

// By pattern, the ones it may end up in: itself when it stays.
const expectedOf = ({
  sorted,
  say,
  stages,
}: History): readonly (readonly Key[])[] => {
  const alike = ALIKE[say];
  const firstSaid = (key: Key) =>
    sorted.findIndex((keys) => keys.includes(key));
  const stageOf = (key: Key) => stages[KEYS.indexOf(key)];

  // Two corrections with the same words make one mistake of the two patterns that alone set them apart.
  const oneMistake = (a: Key, b: Key): boolean =>
    alike.some((one) =>
      alike.some((other) => {
        const only = (these: number, those: number) =>
          sorted[these].filter((key) => !sorted[those].includes(key));

        return (
          only(one, other).join(' ') === a && only(other, one).join(' ') === b
        );
      }),
    );

  const reaches = (from: Key): ReadonlySet<Key> => {
    const reached = new Set<Key>([from]);

    // A set also gives what is added to it on the way.
    for (const each of reached) {
      for (const key of KEYS) {
        // One being fixed goes nowhere, so nothing is one with it through another.
        if (stageOf(each) !== 'being fixed' && oneMistake(each, key)) {
          reached.add(key);
        }
      }
    }

    return reached;
  };

  const goesBefore = (a: Key, b: Key): boolean => {
    if (stageOf(a) !== stageOf(b)) {
      return stageOf(a) === 'waits for the team';
    }
    if (firstSaid(a) !== firstSaid(b)) {
      return firstSaid(a) < firstSaid(b);
    }

    return a < b;
  };

  return KEYS.map((key) => {
    if (stageOf(key) === 'being fixed' || firstSaid(key) === -1) {
      return [key];
    }

    const reached = [...reaches(key)];
    const beingFixed = reached.filter(
      (each) => stageOf(each) === 'being fixed',
    );

    return beingFixed.length > 0
      ? beingFixed
      : reached.filter((each) =>
          reached.every((other) => other === each || goesBefore(each, other)),
        );
  });
};

// ---- The driver ----

const NOW = new Date('2026-12-24T10:00:00.000Z');

const minutesOn = (minutes: number): Date =>
  new Date(NOW.getTime() + minutes * 60_000);

const memberOf = (id: string, at: Date) => ({
  correctionId: CorrectionId.of(id),
  taskId: TaskId.of(`task_${id}`),
  stationId: StationId.of('station_build'),
  at,
  by: 'person' as const,
});

const patternOf = (
  key: Key,
  stage: Stage,
  said: readonly number[],
): Pattern => {
  const surfaces = stage !== 'watching';
  const members = said.map((at) => memberOf(`said_${at}`, minutesOn(at)));
  // Corrections without words, so that the pattern has enough of them to wait for the team.
  const wordless = surfaces
    ? [1, 2, 3].map((each) =>
        memberOf(`${key}_wordless_${each}`, minutesOn(60 + each)),
      )
    : [];
  const [first, ...rest] = [...members, ...wordless];
  const pattern = rest.reduce(
    (each, member) => each.joined(member, surfaces),
    Pattern.ofCorrection({
      id: PatternId.of(`pattern_${key}`),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      key,
      summary: 'The change comes without a test',
      type: 'codebase',
      member: first,
      surfaces,
    }),
  );

  return stage === 'being fixed'
    ? pattern
        .filed({ kind: 'task', taskId: TaskId.of(`fix_${key}`) }, minutesOn(90))
        .followed([{ merged: true, closed: true }], minutesOn(91))
    : pattern;
};

// Six words are enough to name a mistake, five are not.
const WORDS: Readonly<Record<History['say'], readonly string[]>> = {
  'all say the same words': [
    'Please add a test for this!',
    'Please, add a test for this',
    'please ADD a test   for this',
  ],
  'the last says other words': [
    'Please add a test for this!',
    'Please, add a test for this',
    'Please add a name for this!',
  ],
  'all say the same few words': [
    'Please add a test here',
    'Please add a test here',
    'Please add a test here',
  ],
};

const STATES = {
  watching: 'watching',
  'waits for the team': 'surfaced',
  'being fixed': 'fixing',
} as const;

oracleProperty({
  id: 'maintenance-twin-patterns',
  law: {
    statement:
      'When two corrections say the same words, whatever their case, marks and spaces, and each names exactly one mistake that the other does not, those two patterns are the same mistake and become one, and so do all that are joined this way. The one that stays is one being fixed, else one that waits for the team, else the one seen first, by name when both were seen at once. A pattern being fixed never goes into another. Fewer than six words, other words, or a correction that names a further mistake join nothing.',
    authority:
      "correction-twins.spec.ts: 'folds each later pattern into the oldest one', 'pairs a correction naming two mistakes with its twin by the one key they differ in', 'keeps apart corrections that say different things', 'folds nothing when one twin names a second mistake besides the pattern both share', 'keeps apart short corrections that read alike', 'folds a watching twin into a pattern already being fixed', 'folds into what absorption keeps, so every fold names the same pattern' and 'folds nothing when neither twin can take the other in'. That the first name stays when both were seen at once is the code’s own.",
    limits:
      'Three corrections in three patterns of one line, all about the change itself; either all or the first two say the same words. Where two patterns being fixed could take the same one, either may. What happens to the corrections of a pattern that goes is in the unit tests of the pattern.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/correction-twins.ts#twinFoldsOf',
    'src/contexts/maintenance/domain/services/correction-twins.ts#isOlder',
    'src/contexts/maintenance/domain/services/correction-twins.ts#firstSeen',
    'src/contexts/maintenance/domain/services/correction-twins.ts#onlyOneOf',
    'src/contexts/maintenance/domain/services/correction-twins.ts#twinTextOf',
    'src/contexts/maintenance/domain/services/pattern-absorption.ts#patternAbsorptionOf',
    'src/contexts/maintenance/domain/services/pattern-absorption.ts#furtherAlong',
  ],
  histories: HISTORIES,
  label: ({ sorted, say, stages }) =>
    `${sorted.map((keys) => keys.join(' and ')).join('; ')}; ${say}; ${KEYS.map((key, at) => `${key} ${stages[at]}`).join(', ')}`,
  model: expectedOf,
  driver: noting(({ sorted, say, stages }, observe) => {
    const patterns = KEYS.flatMap((key, at) => {
      const said = sorted.flatMap((keys, index) =>
        keys.includes(key) ? [index] : [],
      );

      return said.length > 0 ? [patternOf(key, stages[at], said)] : [];
    });
    const folds = twinFoldsOf(
      patterns,
      new Map(WORDS[say].map((each, at) => [`said_${at}`, each])),
    );

    observe(
      'stages',
      patterns.map((each) => [each.key, each.state]),
    );
    observe(
      'into',
      KEYS.map((key) => folds.find((each) => each.key === key)?.into ?? key),
    );
    observe('folds', folds.length);
  }),
  check: ({ sorted, stages }, observations, expected): Verdict => {
    const said = seen(observations, 'into');
    const into = Array.isArray(said) ? said.map(String) : [];

    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      differs(
        'stages',
        'each pattern as far along as the history says',
        seen(observations, 'stages'),
        KEYS.flatMap((key, at) =>
          sorted.some((keys) => keys.includes(key))
            ? [[key, STATES[stages[at]]]]
            : [],
        ),
      ) ??
      differs(
        'into',
        'the same words are the same mistake',
        into,
        expected.map(
          (allowed, at) =>
            allowed.find((each) => each === into[at]) ?? allowed[0],
        ),
      ) ??
      differs(
        'folds',
        'each goes at most once',
        seen(observations, 'folds'),
        into.filter((each, at) => each !== KEYS[at]).length,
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
      name: 'a pattern goes into one no words join it with',
      law: 'the same words are the same mistake',
      history: { enumerated: 0 },
      corrupt: saying('into', [
        'missing-test',
        'left-out-test',
        'missing-test',
      ]),
    },
  ],
});
