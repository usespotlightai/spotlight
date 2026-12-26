// What keeps a person from filing a pattern now, as its panel says it.
//
//   the fix is in the code, and every task slot is taken          // → every slot is taken
//   the fix is in the config of a station                         // → nothing: a search holds no task slot
//   the fix is in the code, but it goes to the search of another  // → nothing, for the same reason
//   the station refused the search it would go to                 // → the search is refused
import type {
  Pattern,
  PatternLink,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  type FilingBlock,
  filingBlockOf,
} from '@maintenance/domain/services/filing-block';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- A pattern on a line, and one that may lead it ----

interface History {
  readonly fixIn: 'the code' | 'the config' | 'a memory';
  readonly itself: 'waits' | 'was filed' | 'is being searched for';
  readonly refused: boolean;
  // A pattern about the config of the same station that waits for the team, and whether the station refused its search.
  readonly under: 'no other' | 'one to search' | 'one whose search is refused';
  readonly hasStation: boolean;
  readonly openTasks: number;
  readonly most: number;
  // The person who looks may spend the team's money.
  readonly mayFile: boolean;
}

const HISTORIES: readonly History[] = (
  ['the code', 'the config', 'a memory'] as const
).flatMap((fixIn) =>
  (['waits', 'was filed', 'is being searched for'] as const).flatMap((itself) =>
    [false, true].flatMap((refused) =>
      (
        ['no other', 'one to search', 'one whose search is refused'] as const
      ).flatMap((under) =>
        [false, true].flatMap((hasStation) =>
          [0, 1, 2, 3].flatMap((openTasks) =>
            [0, 1, 2].flatMap((most) =>
              [true, false].map((mayFile) => ({
                fixIn,
                itself,
                refused,
                under,
                hasStation,
                openTasks,
                most,
                mayFile,
              })),
            ),
          ),
        ),
      ),
    ),
  ),
);

// ---- The model ----

const expectedOf = (history: History): FilingBlock | null => {
  const { fixIn, itself, refused, under, hasStation, openTasks, most } =
    history;

  if (!history.mayFile) {
    return 'may-not-file';
  }

  if (itself === 'was filed') {
    return 'not-waiting';
  }

  if (itself === 'is being searched for') {
    return 'search-asked';
  }

  const goesWithTheOther = under !== 'no other' && fixIn !== 'a memory';

  if (goesWithTheOther ? under === 'one whose search is refused' : refused) {
    return 'search-refused';
  }

  if (fixIn !== 'the code' || goesWithTheOther) {
    return null;
  }

  if (!hasStation) {
    return 'no-station';
  }

  return openTasks >= most ? 'slots-full' : null;
};

// ---- The driver ----

const NOW = new Date('2026-12-16T10:00:00.000Z');

const STATION = StationId.of('station_build');

const REFUSAL = {
  at: NOW,
  reason: 'The monthly ceiling of the line is spent.',
  retryAt: new Date(NOW.getTime() + 60_000),
};

const FILES_TO = {
  'the code': 'task',
  'the config': 'search',
  'a memory': 'memory',
} as const;

const TYPES = {
  'the code': 'codebase',
  'the config': 'station',
  'a memory': 'memory',
} as const;

const blockOf = (history: History): FilingBlock | null => {
  const { fixIn, itself, refused, under, hasStation, openTasks, most } =
    history;
  const link: PatternLink = {
    to: PatternId.of('lead'),
    reason: 'Seen in the same 2 runs',
    at: NOW,
  };
  const lead = partial<Pattern>({
    id: PatternId.of('lead'),
    type: 'station',
    filesTo: 'search',
    state: 'surfaced',
    link: null,
    fixedIn: null,
    holdsSlot: false,
    mainStation: STATION,
    stationToSearch: STATION,
    searchRefusal: under === 'one whose search is refused' ? REFUSAL : null,
  });
  const pattern = partial<Pattern>({
    id: PatternId.of('pattern'),
    type: TYPES[fixIn],
    filesTo: FILES_TO[fixIn],
    state: itself === 'was filed' ? 'filed' : 'surfaced',
    link: under === 'no other' ? null : link,
    fixedIn: null,
    holdsSlot: false,
    mainStation: STATION,
    stationToSearch: STATION,
    searchRefusal: refused ? REFUSAL : null,
    filingBlock: () =>
      ({
        waits: null,
        'was filed': 'not-waiting' as const,
        'is being searched for': 'search-asked' as const,
      })[itself],
  });
  const open = Array.from({ length: openTasks }, (_, each) =>
    partial<Pattern>({
      id: PatternId.of(`open_${each}`),
      link: null,
      holdsSlot: true,
      fixedIn: TaskId.of(`task_${each}`),
    }),
  );

  return filingBlockOf(
    pattern,
    { hasStation, maxOpen: most },
    [pattern, ...(under === 'no other' ? [] : [lead]), ...open],
    NOW,
    history.mayFile,
  );
};

oracleProperty({
  id: 'maintenance-filing-block',
  law: {
    statement:
      'The panel of a pattern says what keeps a person from filing it, first of all that they may not spend the team’s money. Then that it does not wait for the team, or that a search for it is being asked for. Then that the station refused the search it would go to, its own or that of the pattern it is linked to. Only a pattern that goes to a task needs a work station and a free task slot: one from the code that goes to the search of another needs neither.',
    authority:
      "filing-block.spec.ts: 'lets a surfaced code pattern be filed while a maintenance slot is free', 'says every slot is taken once the open maintenance tasks fill the line', 'says the line has no work station to file a code pattern at', 'lets a station pattern go to a search though every slot is taken, since a search holds no slot', 'lets a pattern from the code go to the search of the pattern it is linked to, though every slot is taken', 'says a person who may not spend the team’s money cannot file, whatever else keeps the pattern from it', 'says a pattern that no longer waits for the team cannot be filed' and 'says a station search is being asked for until the claim runs out'.",
    limits:
      'The pattern it is linked to is about the config of the same station and waits for the team. Each open task holds a slot of its own.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/filing-block.ts#filingBlockOf',
  ],
  histories: HISTORIES,
  label: ({
    fixIn,
    itself,
    refused,
    under,
    hasStation,
    openTasks,
    most,
    mayFile,
  }) =>
    `${mayFile ? 'one who may' : 'one who may not'}: the fix is in ${fixIn}; it ${itself}${refused ? ', and its search was refused' : ''}; it is linked under ${under}; ${hasStation ? 'a' : 'no'} work station; ${openTasks} open tasks of ${most}`,
  model: expectedOf,
  driver: noting((history, observe) => {
    observe('block', blockOf(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'block',
      'what keeps it from being filed',
      seen(observations, 'block'),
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
      name: 'a line without a station takes a task',
      law: 'what keeps it from being filed',
      history: { enumerated: 0 },
      corrupt: saying('block', null),
    },
  ],
});
