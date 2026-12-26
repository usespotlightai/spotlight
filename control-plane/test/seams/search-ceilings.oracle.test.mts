// Whether the ceiling that Spotlight names for a refused search is enough once a person sets it.
//
//   a search under 5 USD is refused; Spotlight names 93.29 USD; a person sets 94 USD  // → it is not refused again
import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { MAX_CEILING, Money } from '@replays/domain/value-objects/money.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  type Answer,
  askedAt,
  PLANNED_SEARCHES,
  type PlannedSearch,
} from './planned-searches';

interface History extends PlannedSearch {
  readonly ceiling: number;
}

const HISTORIES: readonly History[] = PLANNED_SEARCHES.flatMap((each) =>
  [5, 40, 80].map((ceiling) => ({ ...each, ceiling })),
);

const wordOf = (answer: Answer): string =>
  typeof answer === 'string' ? answer : 'refused';

oracleProperty({
  id: 'search-ceilings',
  law: {
    statement:
      'When Spotlight refuses a search because its ceiling is too low, for the search or for replaying the tasks of a pattern first, and names the ceiling it needs, that ceiling is enough: a person who sets it, to the cent or as the whole amount that Spotlight proposes, is not refused again for the ceiling. A ceiling a tenth below it is still too low. Where it names more than 1,000, the most a ceiling can be, 1,000 is too low as well.',
    authority:
      "comparable-sample.ts, at searchShortfall: 'The ceiling a search needs, so that a person raises it once', and at patternSearchCeiling: 'read the same way'. comparable-sample.spec.ts: 'names one ceiling that pays for calibrating first as well as comparing, so the next refusal does not ask for more'. ceiling-raise.vo.ts: 'A written ceiling raised to what a refused start needs, rounded up to a whole amount'.",
    limits:
      'The prices and the replay set stay as they are between the two starts. The searches of a pattern replay six or twelve of its tasks. The month of the line is not covered. Neither are searches whose ceiling Spotlight sizes itself.',
  },
  owns: [
    'src/contexts/replays/domain/services/comparable-sample.ts#searchShortfall',
    'src/contexts/replays/domain/services/comparable-sample.ts#patternSearchCeiling',
    'src/contexts/replays/domain/services/comparable-sample.ts#ceilingThatSuffices',
    'src/contexts/replays/domain/services/comparable-sample.ts#comparableShortfall',
    'src/contexts/replays/domain/services/comparable-sample.ts#calibrationShortfall',
    'src/contexts/replays/domain/services/comparable-sample.ts#judgedSearchBudget',
  ],
  histories: HISTORIES,
  label: (history) => JSON.stringify(history),
  model: () => ({
    after: { set: 'enough', proposed: 'enough', lower: 'refused' },
    atTheMost: 'refused',
  }),
  driver: noting((history: History, observe) => {
    const needed = askedAt(history, history.ceiling);

    if (typeof needed === 'string') {
      observe('refused', false);
      return;
    }

    if (needed.amount > MAX_CEILING) {
      observe('refused', false);
      observe('at the most', wordOf(askedAt(history, MAX_CEILING)));
      return;
    }

    const proposed = CeilingRaise.of({
      ceiling: 'search',
      onStation: false,
      written: Money.ceiling(history.ceiling, 'USD'),
      needed,
    });
    const lower = needed.amount * 0.9;

    observe('refused', true);
    observe('after', {
      set: wordOf(askedAt(history, needed.amount)),
      proposed: proposed && wordOf(askedAt(history, proposed.to.amount)),
      lower:
        lower <= history.ceiling || wordOf(askedAt(history, lower)) !== 'enough'
          ? 'refused'
          : 'enough',
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    (seen(observations, 'refused') === true
      ? differs(
          'after',
          'the ceiling it names is enough',
          seen(observations, 'after'),
          expected.after,
        )
      : null) ??
    (seen(observations, 'at the most') === undefined
      ? null
      : differs(
          'at the most',
          'more than the most is named only where the most is too low',
          seen(observations, 'at the most'),
          expected.atTheMost,
        )) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'the ceiling a person set is refused again',
      law: 'the ceiling it names is enough',
      history: { enumerated: 0 },
      corrupt: saying('after', {
        set: 'refused',
        proposed: 'refused',
        lower: 'refused',
      }),
    },
  ],
});
