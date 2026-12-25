// When Spotlight searches again for a pattern whose last search ended with a verdict: on what is new since then, never on what that search knew.
//
//   it was seen on two tasks, then on three new ones               // → searched again
//   it was seen on two tasks, then on two new ones                 // → not yet
//   three more corrections, all on tasks it was seen on            // → not yet
//   the last search compared on something else                     // → searched again, a day later
import { ON_STATION_SUCCESS } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  aSearchedPattern,
  memberOf,
} from '@maintenance/domain/aggregates/pattern.fake-spec';
import { searchAgainOf } from '@maintenance/domain/services/search-again';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// ---- A pattern of corrections, and what came since its search ended ----

const COMPARED = [
  'its own claim',
  'the success of the station',
  'the signal of another pattern',
  'nothing Spotlight knows',
] as const;

interface History {
  readonly comparedOn: (typeof COMPARED)[number];
  readonly leftTo: 'team' | 'retry' | 'canary';
  // Tasks it was seen on before the end, beside the two that surfaced it.
  readonly tasksBefore: number;
  readonly newTasks: number;
  // New corrections on a task it was seen on before.
  readonly oldTaskAgain: number;
  // New tasks at another station; with many of them the pattern moves there.
  readonly elsewhere: number;
  readonly hours: number;
}

const HISTORIES: readonly History[] = COMPARED.flatMap((comparedOn) =>
  (['team', 'retry', 'canary'] as const).flatMap((leftTo) =>
    [0, 1, 3].flatMap((tasksBefore) =>
      [0, 1, 2, 3, 4, 5].flatMap((newTasks) =>
        [0, 3].flatMap((oldTaskAgain) =>
          [0, 1, 15].flatMap((elsewhere) =>
            [23, 24, 100].map((hours) => ({
              comparedOn,
              leftTo,
              tasksBefore,
              newTasks,
              oldTaskAgain,
              elsewhere,
              hours,
            })),
          ),
        ),
      ),
    ),
  ),
);

// ---- The model ----

const FEWEST_NEW_TASKS = 3;

const expectedOf = (history: History): unknown => {
  if (
    history.leftTo !== 'team' ||
    history.comparedOn === 'nothing Spotlight knows' ||
    history.hours < 24
  ) {
    return null;
  }

  if (history.comparedOn !== 'its own claim') {
    return {
      kind: 'signal',
      from:
        history.comparedOn === 'the success of the station'
          ? 'success'
          : 'unused-skill',
      to: 'judged-claim',
    };
  }

  const known = 2 + history.tasksBefore;
  const fresh = history.elsewhere > 1 ? history.elsewhere : history.newTasks;

  return fresh >= known && fresh >= FEWEST_NEW_TASKS
    ? { kind: 'evidence', seen: known, since: fresh }
    : null;
};

// ---- The driver ----

const HOUR_MS = 3_600_000;

const ENDED = Date.parse('2026-12-03T07:00:00.000Z');

const at = (hours: number): Date => new Date(ENDED + hours * HOUR_MS);

const CODES = {
  // The same signal, in the words that search had.
  'its own claim': '{"mode":"judged-claim","claim":"The words of that search"}',
  'the success of the station': ON_STATION_SUCCESS,
  'the signal of another pattern': '{"mode":"unused-skill"}',
  'nothing Spotlight knows': null,
} as const;

const numbered = (count: number, name: string): readonly string[] =>
  Array.from({ length: count }, (_, each) => `${name}_${each}`);

const asked = (history: History): unknown => {
  const { tasksBefore, newTasks, oldTaskAgain, elsewhere, hours } = history;
  const searched = numbered(tasksBefore, 'before').reduce(
    (pattern, task) => pattern.joined(memberOf(task, task, at(-1)), true),
    aSearchedPattern('pattern_1', at(-48)),
  );
  const ended = searched.searchEnded(
    'No candidate did better.',
    at(0),
    history.leftTo,
    CODES[history.comparedOn],
  );
  const came = [
    ...numbered(newTasks, 'new').map((task) => memberOf(task, task, at(1))),
    ...numbered(oldTaskAgain, 'again').map((id) =>
      memberOf(id, 'task_1', at(1)),
    ),
    ...numbered(elsewhere, 'elsewhere').map((task) => ({
      ...memberOf(task, task, at(1)),
      stationId: StationId.of('station_review'),
    })),
  ];

  return searchAgainOf(
    came.reduce((pattern, member) => pattern.joined(member, true), ended),
    at(hours),
  );
};

oracleProperty({
  id: 'maintenance-search-again',
  law: {
    statement:
      'Spotlight searches again for a pattern of corrections whose search ended with a verdict for two reasons only, and never within a day. Either searches now compare on the own claim of the pattern and that search compared on something else. Or the pattern was seen, at the station a search would run at now, on at least three new tasks, and on at least as many as that search knew. A search that ended without a verdict, or whose comparison Spotlight does not know, gives no such reason.',
    authority:
      "search-again.spec.ts: 'searches again once searches compare on the pattern’s own signal where that search compared on the station’s success, after a day', 'searches again once the pattern showed on at least as many new tasks at the station as that search saw, and on 3 or more', 'counts only the tasks at the station it was searched at', 'leaves it to the team when Spotlight does not know what that search compared on, as for a change a person closed' and 'compares a canary’s code, which names only its detector, by that mode (DOP-33)'.",
    limits:
      'Patterns of corrections; one of usage, a refusal of the station and a hand back are in search-again.spec.ts and pattern-filing.service.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/search-again.ts#modeOf',
    'src/contexts/maintenance/domain/services/search-again.ts#tasksAround',
    'src/contexts/maintenance/domain/services/search-again.ts#searchAgainOf',
  ],
  histories: HISTORIES,
  label: (history) =>
    `the search compared on ${history.comparedOn}, left it to ${history.leftTo}, and knew ${2 + history.tasksBefore} tasks; since then ${history.newTasks} new tasks, ${history.oldTaskAgain} corrections on an old one and ${history.elsewhere} tasks elsewhere, in ${history.hours} hours`,
  model: expectedOf,
  driver: noting((history, observe) => {
    observe('again', asked(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'again',
      'searched again only on what is new',
      seen(observations, 'again'),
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
      name: 'it searches again within a day',
      law: 'searched again only on what is new',
      history: { enumerated: 0 },
      corrupt: saying('again', { kind: 'evidence', seen: 2, since: 0 }),
    },
  ],
});
