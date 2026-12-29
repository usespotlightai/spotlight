// How a figure changed from one period to the next.
//
//   4 to 6 runs, up is better    // → up by half, good
//   2% to 7% sent back           // → up by 5 points, bad
import {
  type Better,
  DELTA_UNITS,
  deltaOf,
  spendDeltaOf,
} from '@insights/domain/value-objects/delta.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const FIGURES = [null, 0, 0.0004, 0.0005, 0.02, 0.0205, 0.07, 1, 4, 6] as const;
const BETTER = ['up', 'down', 'neither'] as const satisfies readonly Better[];

const rounded = (value: number | null): number | null =>
  value === null ? null : Number(value.toFixed(9));

oracleProperty({
  id: 'insights-changes-between',
  law: {
    statement:
      'A count changes by a share of what it was, with none to give from zero, and a share by points. It is good when it moved the better way, bad the other way, and flat when neither is better or it did not move, which a share by less than a twentieth of a point did not. Nothing is said when either side is unknown, or in different currencies.',
    authority:
      "delta.vo.spec.ts: 'changes a count by a relative percent, good when it rose and up is better', 'rises from zero with no percent to give', 'gives points from a share of zero, never from zero', 'counts a share that moved by less than a twentieth of a point as the same', 'has no change where either side is unknown', and 'has no change across currencies or where either side has no spend'.",
    limits: 'No negative figures.',
  },
  owns: [
    'src/contexts/insights/domain/value-objects/delta.vo.ts#deltaOf',
    'src/contexts/insights/domain/value-objects/delta.vo.ts#directionOf',
    'src/contexts/insights/domain/value-objects/delta.vo.ts#byOf',
    'src/contexts/insights/domain/value-objects/delta.vo.ts#toneOf',
    'src/contexts/insights/domain/value-objects/delta.vo.ts#spendDeltaOf',
  ],
  histories: FIGURES.flatMap((before) =>
    FIGURES.flatMap((now) =>
      DELTA_UNITS.flatMap((unit) =>
        BETTER.map((better) => ({ before, now, unit, better })),
      ),
    ),
  ),
  label: ({ before, now, unit, better }) =>
    `${before} to ${now} in ${unit}, better ${better}`,
  resolve: (history) => history,
  model: ({ before, now, unit, better }) => {
    if (before === null || now === null) {
      return { delta: null, spend: null, abroad: null };
    }

    // In ten-thousandths, so that a twentieth of a point is exactly 5.
    const moved = Math.round((now - before) * 10_000);
    const same = unit === 'points' ? Math.abs(moved) < 5 : moved === 0;
    const up = moved > 0;
    const delta = same
      ? { by: 0, fromZero: false, direction: 'same', tone: 'flat' }
      : {
          by:
            unit === 'points'
              ? rounded(now - before)
              : before === 0
                ? null
                : rounded((now - before) / before),
          fromZero: unit === 'percent' && before === 0,
          direction: up ? 'up' : 'down',
          tone:
            better === 'neither'
              ? 'flat'
              : (better === 'up') === up
                ? 'good'
                : 'bad',
        };

    return { delta, spend: unit === 'percent' ? delta : null, abroad: null };
  },
  driver: noting(({ before, now, unit, better }, observe) => {
    const read = (delta: ReturnType<typeof deltaOf>) =>
      delta && {
        by: rounded(delta.by),
        fromZero: delta.fromZero,
        direction: delta.direction,
        tone: delta.tone,
      };
    const money = (amount: number | null, currency: string) =>
      amount === null ? null : { amount, currency };

    observe('change', {
      delta: read(deltaOf(now, before, { better, unit })),
      spend:
        unit === 'percent'
          ? read(spendDeltaOf(money(now, 'USD'), money(before, 'USD'), better))
          : null,
      abroad: read(
        spendDeltaOf(money(now, 'USD'), money(before, 'EUR'), better),
      ),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'change',
      'a share of what it was, or points',
      seen(observations, 'change'),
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
      law: 'a share of what it was, or points',
      history: { enumerated: 1 },
      corrupt: saying('change', 'nothing'),
    },
  ],
});
