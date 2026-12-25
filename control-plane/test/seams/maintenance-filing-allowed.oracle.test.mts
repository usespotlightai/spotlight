// Whether a person may file a pattern as a task now, at which station, and with which words.
//
//   the station can open pull requests, by itself or by passing on   // → filed there
//   no station it hands to can                                       // → refused
//   the person chose a station of another line                       // → refused
//   the person left the title blank                                  // → refused
import { InvalidTaskEditError } from '@maintenance/domain/exceptions/invalid-task-edit.error';
import { PatternNotRoutableError } from '@maintenance/domain/exceptions/pattern-not-routable.error';
import {
  ensureFilesTask,
  ensureTaskChangeFits,
  ensureTaskTextGiven,
  filingStationOf,
  type StationDelivers,
  takesMaintenanceTasks,
} from '@maintenance/domain/services/filing-station';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- What a person files, and on which line ----

const DELIVERS = [
  'itself',
  'passing-on',
  'never',
] as const satisfies readonly StationDelivers[];

const KINDS = ['task', 'search', 'memory', 'memory-change', 'team'] as const;

const TEXTS = [null, '', ' \n', 'Add the null check'] as const;

interface History {
  // Whether the maintenance station can bring a pull request; null when the line names none.
  readonly named: StationDelivers | null;
  readonly other: StationDelivers;
  readonly chosen: 'none' | 'the named one' | 'the other one' | 'one elsewhere';
  readonly goesTo: (typeof KINDS)[number];
  readonly title: (typeof TEXTS)[number];
  readonly description: (typeof TEXTS)[number];
}

const HISTORIES: readonly History[] = [null, ...DELIVERS].flatMap((named) =>
  DELIVERS.flatMap((other) =>
    (
      ['none', 'the named one', 'the other one', 'one elsewhere'] as const
    ).flatMap((chosen) =>
      KINDS.flatMap((goesTo) =>
        TEXTS.flatMap((title) =>
          TEXTS.map((description) => ({
            named,
            other,
            chosen,
            goesTo,
            title,
            description,
          })),
        ),
      ),
    ),
  ),
);

// ---- The model ----

interface Expected {
  readonly station: string;
  readonly namedTakesTasks: boolean;
  readonly asTask: 'allowed' | 'refused';
  readonly changed: 'allowed' | 'refused';
  readonly words: 'allowed' | 'refused';
}

const REFUSED = 'refused';

const stationFor = ({ named, other, chosen }: History): string => {
  const at = {
    none: { name: 'named', delivers: named },
    'the named one': { name: 'named', delivers: named },
    'the other one': { name: 'other', delivers: other },
    'one elsewhere': null,
  }[chosen];

  return at === null || at.delivers === null || at.delivers === 'never'
    ? REFUSED
    : at.name;
};

const expectedOf = (history: History): Expected => {
  const { goesTo, title, description, named } = history;
  const isTask = goesTo === 'task';
  const blank = [title, description].some(
    (each) => each === '' || each === ' \n',
  );

  return {
    station: stationFor(history),
    namedTakesTasks: named === 'itself' || named === 'passing-on',
    asTask: isTask ? 'allowed' : 'refused',
    // A person who changed nothing may file it wherever it goes.
    changed:
      isTask || (title === null && description === null)
        ? 'allowed'
        : 'refused',
    words: blank ? 'refused' : 'allowed',
  };
};

// ---- The driver ----

// Only a refusal with a reason for the person is one; anything else thrown is a failure.
const outcomeOf = (work: () => void): 'allowed' | 'refused' => {
  try {
    work();

    return 'allowed';
  } catch (error) {
    if (
      error instanceof PatternNotRoutableError ||
      error instanceof InvalidTaskEditError
    ) {
      return 'refused';
    }

    throw error;
  }
};

const observed = (history: History): Expected => {
  const { named, other, chosen, goesTo, title, description } = history;
  const stationOf = (name: string, delivers: StationDelivers) => ({
    id: StationId.of(name),
    name,
    delivers,
  });
  const maintenance = named === null ? null : stationOf('named', named);
  const line = {
    station: maintenance,
    stations: [
      ...(maintenance === null ? [] : [maintenance]),
      stationOf('other', other),
    ],
  };
  const choice = {
    none: null,
    'the named one': StationId.of('named'),
    'the other one': StationId.of('other'),
    'one elsewhere': StationId.of('elsewhere'),
  }[chosen];
  let station = REFUSED;

  outcomeOf(() => {
    station = filingStationOf(line, choice).id.value;
  });

  return {
    station,
    namedTakesTasks: takesMaintenanceTasks(maintenance),
    asTask: outcomeOf(() => ensureFilesTask(goesTo)),
    changed: outcomeOf(() =>
      ensureTaskChangeFits(goesTo, title !== null || description !== null),
    ),
    words: outcomeOf(() => ensureTaskTextGiven({ title, description })),
  };
};

oracleProperty({
  id: 'maintenance-filing-allowed',
  law: {
    statement:
      'A maintenance task goes to the station the person chose, else to the maintenance station of the line, and only to a station of that line from which a pull request can open, there or at a station it hands to. Only a pattern whose cause is in the code goes to a task, and only then may a person change the title or the text first. A changed title or text is never blank.',
    authority:
      "filing-station.spec.ts: 'is the maintenance station of the line when nobody chose one', 'is the work station a person chose on the line', 'is never a station off the line, nor missing', 'refuses a station from which no pull request can open, chosen or named by the line', 'takes a station that passes its tasks on to one that opens pull requests', 'is only for a pattern that goes to a task' and 'refuses a blank title or description, and takes none as no change'.",
    limits:
      'A line with at most two work stations. Which station can open a pull request is worked out elsewhere. The words of a refusal are in the specs.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/filing-station.ts#takesMaintenanceTasks',
    'src/contexts/maintenance/domain/services/filing-station.ts#ensureDelivers',
    'src/contexts/maintenance/domain/services/filing-station.ts#filingStationOf',
    'src/contexts/maintenance/domain/services/filing-station.ts#ensureFilesTask',
    'src/contexts/maintenance/domain/services/filing-station.ts#ensureTaskChangeFits',
    'src/contexts/maintenance/domain/services/filing-station.ts#ensureTaskTextGiven',
  ],
  histories: HISTORIES,
  label: ({ named, other, chosen, goesTo, title, description }) =>
    `the maintenance station delivers ${named ?? 'nothing, there is none'}, the other ${other}; the person chose ${chosen}; it goes to ${goesTo}, with title ${JSON.stringify(title)} and text ${JSON.stringify(description)}`,
  model: expectedOf,
  driver: noting((history, observe) => {
    observe('filing', observed(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'filing',
      'only a task that a station can finish',
      seen(observations, 'filing'),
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
      law: 'only a task that a station can finish',
      history: { enumerated: 0 },
      corrupt: saying('filing', {
        station: 'named',
        namedTakesTasks: true,
        asTask: 'allowed',
        changed: 'allowed',
        words: 'allowed',
      }),
    },
  ],
});
