// Whether the ceiling Spotlight sizes for a search pays for what the search needs, as nobody can raise such a ceiling.
//
//   a line writes no search ceiling; Spotlight sizes one of 72 USD  // → the search is not refused for that ceiling
import {
  searchBudgetOf,
  searchNeedOf,
} from '@replays/domain/services/sized-ceilings';
import { MAX_CEILING, Money } from '@replays/domain/value-objects/money.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  answerAt,
  needOf,
  PLANNED_SEARCHES,
  type PlannedSearch,
} from './planned-searches';

// A month that holds any plan whole.
const AMPLE = Money.of(10 * MAX_CEILING, 'USD');

const ASKED_CEILING = 25;

oracleProperty({
  id: 'search-sized-ceilings',
  law: {
    statement:
      'Where Spotlight sizes the ceiling of a search itself, the search is not refused because that ceiling is too low for calibrating first or for comparing.',
    authority:
      "search-policy.vo.ts, at raiseTo: 'A written ceiling below what a search needs is raised where it is written; a sized one already fits.' sized-ceilings.spec.ts: 'leaves a search sized to it short of nothing it needs before it picks'.",
    limits:
      'A month that holds the whole plan, prices that stay as they are, and plans that need at most 1,000, the most a ceiling may be. A sized ceiling can still be too low for replaying the tasks of a pattern first, such as when every task of the replay set is of the pattern: that is known and not covered. How much more than the least it sizes is not covered either.',
  },
  owns: [
    'src/contexts/replays/domain/services/sized-ceilings.ts#searchNeedOf',
    'src/contexts/replays/domain/services/sized-ceilings.ts#searchBudgetOf',
  ],
  histories: PLANNED_SEARCHES,
  label: (history) => JSON.stringify(history),
  model: () => 'enough',
  driver: noting((history: PlannedSearch, observe) => {
    const need = needOf(history, ASKED_CEILING);
    const least = searchNeedOf(need);

    // No ceiling may be that high, so the search is refused whatever Spotlight sizes.
    if (least === null || least.amount > MAX_CEILING) {
      return;
    }

    const sized = searchBudgetOf(
      { ceilingSized: true },
      { ...need, month: { ceiling: AMPLE, left: AMPLE } },
    );
    const answer = answerAt(history, sized.budget.ceiling.amount);

    // The tasks of a pattern can still refuse it alone; the law leaves that out.
    observe(
      'answer',
      typeof answer === 'string'
        ? answer
        : answer.for === 'the pattern'
          ? 'enough'
          : 'refused',
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    (seen(observations, 'answer') === undefined
      ? null
      : differs(
          'answer',
          'a sized ceiling is enough',
          seen(observations, 'answer'),
          expected,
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
      name: 'the search is refused',
      law: 'a sized ceiling is enough',
      history: { enumerated: 0 },
      corrupt: saying('answer', 'refused'),
    },
  ],
});
