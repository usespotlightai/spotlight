// What a config change is compared with, and why it cannot be.
//
//   9 runs before, 10 after         // → too few runs before
//   9 before, but 10 of the config it brought back  // → compared with that one
import {
  baselineRunsOf,
  type MeasuredRun,
  measureOutcomesOf,
} from '@insights/domain/services/change-outcome-verdicts';
import type { ChangeMeasure } from '@insights/domain/value-objects/change-measure';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const COUNTS = [0, 9, 10] as const;
const PRICES = ['priced', 'two currencies', 'one without a price'] as const;
const TURNS = ['worse', 'better'] as const;
const SUCCESS = ['all succeed', 'none succeed'] as const;

type Price = (typeof PRICES)[number];

const runsOf = (
  side: string,
  count: number,
  price: Price,
  succeeded: boolean,
  bad: boolean,
): readonly MeasuredRun[] =>
  Array.from({ length: count }, (_, index) => ({
    runId: RunId.of(`${side} ${index}`),
    beganAt: new Date(Date.UTC(2026, 8, 30, index)),
    size: 'small',
    followUps: bad ? 3 : 0,
    sentBackOrHeld: bad,
    succeeded,
    cost:
      price === 'one without a price' && index === 0
        ? null
        : {
            amount: 1,
            currency:
              price === 'two currencies' && side === 'after' ? 'EUR' : 'USD',
          },
    asked: bad,
    runTimeMs: bad ? 9000 : 1000,
  }));

oracleProperty({
  id: 'insights-outcome-comparisons',
  law: {
    statement:
      'A change is compared from ten runs on each side, and says why not otherwise: two currencies first, then too few before, too few after, and no successful run. Either way it shows what each side with runs to compare measured, and how many there were. It is compared with the config before it, unless that one has under ten runs to compare and the config it brought back has ten.',
    authority:
      "change-outcome-verdicts.spec.ts: 'compares nothing below 10 runs on either side, gives no verdict, and still shows both values', 'prices only runs with a known cost, and compares no costs in two currencies', 'has no cost per successful run and no verdict on it without a successful run', and 'compares with the config before the change unless it ran too few runs and the config brought back ran enough'.",
    limits:
      'Runs of one size, each side all alike, so not how wide the interval of a real difference is.',
  },
  owns: [
    'src/contexts/insights/domain/services/change-outcome-verdicts.ts#baselineRunsOf',
    'src/contexts/insights/domain/services/change-outcome-verdicts.ts#comparableRunsOf',
    'src/contexts/insights/domain/services/change-outcome-verdicts.ts#causeOfNoComparison',
    'src/contexts/insights/domain/services/change-outcome-verdicts.ts#outcomeOf',
    'src/contexts/insights/domain/services/change-outcome-verdicts.ts#verdictOf',
    'src/contexts/insights/domain/services/change-outcome-verdicts.ts#measuredFor',
  ],
  histories: COUNTS.flatMap((before) =>
    COUNTS.flatMap((restored) =>
      COUNTS.flatMap((after) =>
        PRICES.flatMap((price) =>
          SUCCESS.flatMap((success) =>
            TURNS.map((turn) => ({
              before,
              restored,
              after,
              price,
              success,
              turn,
            })),
          ),
        ),
      ),
    ),
  ),
  label: ({ before, restored, after, price, success, turn }) =>
    `${before} before, ${restored} restored, ${after} after, ${price}, ${success}, ${turn}`,
  resolve: (history) => history,
  model: ({ before, restored, after, price, success, turn }) => {
    const useRestored = before < 10 && restored === 10;
    const was = useRestored ? restored : before;
    const causeOf = (one: number, other: number): string | null =>
      one < 10 ? 'few-runs-before' : other < 10 ? 'few-runs-after' : null;
    const measured = (good: number, bad: number) => {
      const [first, then] = turn === 'worse' ? [good, bad] : [bad, good];
      const uncompared = causeOf(was, after);

      return {
        before: was > 0 ? first : null,
        after: after > 0 ? then : null,
        difference:
          uncompared !== null
            ? null
            : { low: then - first, high: then - first },
        verdict: uncompared !== null ? null : turn,
        uncompared,
        currency: null,
        runsBefore: was,
        runsAfter: after,
        likeWithLike: was > 0 && after > 0,
      };
    };

    const mixed = price === 'two currencies' && was > 0 && after > 0;
    const pricedOf = (count: number): number =>
      mixed
        ? 0
        : price === 'one without a price'
          ? Math.max(0, count - 1)
          : count;
    const [pricedBefore, pricedAfter] = [pricedOf(was), pricedOf(after)];
    const each = success === 'all succeed' ? 1 : null;
    const noCost = mixed
      ? 'mixed-currencies'
      : (causeOf(pricedBefore, pricedAfter) ??
        (each === null ? 'no-successful-run' : null));
    const oneCurrency = price === 'two currencies' && was === 0 ? 'EUR' : 'USD';

    return {
      baseline: useRestored ? 'restored-config' : 'previous-config',
      followUps: measured(0, 3),
      sentBack: measured(0, 1),
      asked: measured(0, 1),
      time: measured(1000, 9000),
      cost: {
        before: pricedBefore > 0 ? each : null,
        after: pricedAfter > 0 ? each : null,
        difference: noCost !== null ? null : { low: 0, high: 0 },
        verdict: noCost !== null ? null : 'no-clear-difference',
        uncompared: noCost,
        currency: pricedBefore + pricedAfter > 0 ? oneCurrency : null,
        runsBefore: pricedBefore,
        runsAfter: pricedAfter,
        likeWithLike: pricedBefore > 0 && pricedAfter > 0,
      },
    };
  },
  driver: noting((history, observe) => {
    const { before, restored, after, price, success, turn } = history;
    const worse = turn === 'worse';
    const succeeded = success === 'all succeed';
    const now = runsOf('after', after, price, succeeded, worse);
    const { baseline, runs } = baselineRunsOf(
      runsOf('before', before, price, succeeded, !worse),
      runsOf('restored', restored, price, succeeded, !worse),
      now,
    );
    const outcomes = measureOutcomesOf(runs, now, 'seed');
    const saidOf = (measure: ChangeMeasure) => {
      const outcome = outcomes.find((each) => each.measure === measure);

      if (!outcome) {
        return null;
      }

      const { difference, measure: _measure, ...rest } = outcome;

      return {
        ...rest,
        difference: difference && {
          low: difference.low,
          high: difference.high,
        },
      };
    };

    observe('comparison', {
      baseline,
      followUps: saidOf('follow-ups-per-run'),
      sentBack: saidOf('sent-back-or-held-rate'),
      asked: saidOf('asked-a-person-rate'),
      time: saidOf('run-time'),
      cost: saidOf('cost-per-successful-run'),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'comparison',
      'ten runs on each side',
      seen(observations, 'comparison'),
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
      law: 'ten runs on each side',
      history: { enumerated: 1 },
      corrupt: saying('comparison', 'nothing'),
    },
  ],
});
