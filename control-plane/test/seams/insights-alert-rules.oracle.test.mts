// When a station alert's rule is crossed, and which rules can be set.
//
//   rises by 20 points: 50% against 30%  // → crossed, at exactly its threshold
//   above 2: 2                           // → not crossed
import {
  ALERT_CONDITIONS,
  type AlertCondition,
  AlertRule,
} from '@insights/domain/value-objects/alert-rule.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

// In hundredths, so that a rate lands exactly on a threshold.
const HUNDREDTHS = [0, 10, 29, 30, 50, 57, 100] as const;
const BASELINES = [null, ...HUNDREDTHS] as const;
const THRESHOLDS = [0, 20, 28, 50] as const;
const OVERS = [1, 3] as const;

interface Rule {
  readonly condition: AlertCondition;
  readonly threshold: number;
  readonly over: number;
}

const RULES: readonly Rule[] = ALERT_CONDITIONS.flatMap((condition) =>
  THRESHOLDS.flatMap((threshold) =>
    OVERS.map((over) => ({ condition, threshold, over })),
  ),
);

const crosses = (
  { condition, threshold }: Rule,
  value: number,
  baseline: number | null,
): boolean => {
  if (condition === 'above') {
    return value > threshold;
  }
  if (condition === 'below') {
    return value < threshold;
  }

  return (
    baseline !== null &&
    (condition === 'risesBy' ? value - baseline : baseline - value) >= threshold
  );
};

oracleProperty({
  id: 'insights-alert-rules',
  law: {
    statement:
      'A rise or fall is crossed at its threshold or past it, and a level only past it. A rise or fall compares with the runs before, so it needs twice its runs and is never crossed without them.',
    authority:
      "alert-rule.vo.spec.ts: 'fires on a rise of at least its threshold against the runs before', 'fires on a fall of at least its threshold against the runs before', 'fires past a level, and not on it', and 'needs twice its runs to compare a rise or fall, and its runs alone for a level'.",
    limits: 'Not the rules it refuses to set.',
  },
  owns: [
    'src/contexts/insights/domain/value-objects/alert-rule.vo.ts#AlertRule.crossedBy',
    'src/contexts/insights/domain/value-objects/alert-rule.vo.ts#AlertRule.runsNeeded',
    'src/contexts/insights/domain/value-objects/alert-rule.vo.ts#AlertRule.compares',
  ],
  histories: RULES.flatMap((rule) =>
    HUNDREDTHS.flatMap((value) =>
      BASELINES.map((baseline) => ({ rule, value, baseline })),
    ),
  ),
  label: ({ rule, value, baseline }) =>
    `${rule.condition} ${rule.threshold} over ${rule.over}: ${value} against ${baseline}`,
  resolve: (history) => history,
  model: ({ rule, value, baseline }) => ({
    crossed: crosses(rule, value, baseline),
    needs:
      rule.condition === 'risesBy' || rule.condition === 'fallsBy'
        ? rule.over * 2
        : rule.over,
  }),
  driver: noting(({ rule, value, baseline }, observe) => {
    const set = AlertRule.of({
      measure: 'sent_back_rate',
      [rule.condition]: rule.threshold / 100,
      over: rule.over,
    });

    observe('rule', {
      crossed: set.crossedBy({
        value: value / 100,
        baseline: baseline === null ? null : baseline / 100,
      }),
      needs: set.runsNeeded,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'rule',
      'at a move, past a level',
      seen(observations, 'rule'),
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
      law: 'at a move, past a level',
      history: { enumerated: 1 },
      corrupt: saying('rule', 'nothing'),
    },
  ],
});
