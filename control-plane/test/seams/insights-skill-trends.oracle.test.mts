// Whether a skill is used more or less, over the latest two weeks against those before.
//
//   1 of 10 before, 3 of 10 lately  // → rising
import {
  skillTrendOf,
  type WeekUse,
} from '@insights/domain/services/skill-trend';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const WEEKS: readonly WeekUse[] = [
  { runs: 0, used: 0 },
  { runs: 4, used: 4 },
  { runs: 5, used: 0 },
  { runs: 5, used: 1 },
  { runs: 10, used: 3 },
  { runs: 10, used: 10 },
];

oracleProperty({
  id: 'insights-skill-trends',
  law: {
    statement:
      'A skill rises or falls when the share of runs that used it in the latest two weeks is at least 20 points from the weeks before, and is flat otherwise. Nothing is said without a week before them, or with fewer than five runs on either side.',
    authority:
      "skill-trend.spec.ts: 'rises when the latest two weeks’ share of runs that used it is 20 points above the weeks before', 'counts a move of exactly 20 points', 'says nothing with fewer than five runs on either side', and 'says nothing without a week before the latest two'.",
    limits: 'At most four weeks.',
  },
  owns: ['src/contexts/insights/domain/services/skill-trend.ts#skillTrendOf'],
  histories: sequences(WEEKS, 4),
  label: (weeks) =>
    weeks.map((each) => `${each.used} of ${each.runs}`).join(', ') ||
    'no weeks',
  resolve: (weeks) => weeks,
  model: (weeks) => {
    const sum = (from: number, to: number) =>
      weeks.slice(from, to).reduce(
        (total, each) => ({
          runs: total.runs + each.runs,
          used: total.used + each.used,
        }),
        { runs: 0, used: 0 },
      );
    const earlier = sum(0, Math.max(0, weeks.length - 2));
    const lately = sum(Math.max(0, weeks.length - 2), weeks.length);

    if (earlier.runs < 5 || lately.runs < 5) {
      return null;
    }

    // Points to a millionth, so that a move of exactly 20 is one.
    const moved = Number(
      ((lately.used / lately.runs - earlier.used / earlier.runs) * 100).toFixed(
        6,
      ),
    );

    return moved >= 20 ? 'rising' : moved <= -20 ? 'falling' : 'flat';
  },
  driver: noting((weeks, observe) => {
    observe('trend', skillTrendOf(weeks));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'trend',
      '20 points over five runs',
      seen(observations, 'trend'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: '20 points over five runs',
      history: { enumerated: 1 },
      corrupt: saying('trend', 'nothing'),
    },
  ],
});
