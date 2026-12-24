// What a team spends on grouping corrections in a month, as sessions are reserved and priced.
//
//   reserve four times, then once more  // → the fifth is refused, though nothing is spent yet
import {
  ESTIMATED,
  GroupingSpend,
  nextMonthStart,
  reported,
  type SessionCharge,
} from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const NOW = new Date('2026-12-11T10:00:00.000Z');
const NEXT_MONTH = '2027-01-01T00:00:00.000Z';
const IN_TEN_MINUTES = '2026-12-11T10:10:00.000Z';

// Four sessions at their estimate of $0.25.
const CAP = 1;
const ESTIMATE = 0.25;

// How each charge counts: what it adds, or null when it is refused.
const CHARGES = {
  nothing: { charge: reported({ amount: 0, currency: 'USD' }), adds: 0 },
  'half a dollar': {
    charge: reported({ amount: 0.5, currency: 'usd' }),
    adds: 0.5,
  },
  'two dollars': { charge: reported({ amount: 2, currency: 'USD' }), adds: 2 },
  'no price': { charge: reported(null), adds: ESTIMATE },
  euros: { charge: reported({ amount: 9, currency: 'EUR' }), adds: ESTIMATE },
  'an estimate': { charge: ESTIMATED, adds: ESTIMATE },
  'less than nothing': {
    charge: reported({ amount: -1, currency: 'USD' }),
    adds: null,
  },
} as const satisfies Record<
  string,
  { readonly charge: SessionCharge; readonly adds: number | null }
>;

type Charge = keyof typeof CHARGES;

// The oldest reserved session is priced. Again and unknown name a session that is reserved already, and one that never was.
type Step = 'reserve' | 'reserve again' | 'price unknown' | Charge;

const STEPS = [
  'reserve',
  'reserve again',
  'price unknown',
  'nothing',
  'half a dollar',
  'two dollars',
  'no price',
  'euros',
  'an estimate',
  'less than nothing',
] as const satisfies readonly Step[];

const UNPRICED: readonly Step[] = ['no price', 'euros'];

oracleProperty({
  id: 'maintenance-grouping-spend',
  law: {
    statement:
      'A session is reserved only while what is spent and $0.25 for each reserved session stay under the cap. Once priced, it counts what it cost in dollars, or $0.25 without a price in dollars. A refused step changes nothing. A task that is refused may try again on the first of the next month once the cap is spent, and in ten minutes while it is not.',
    authority:
      "grouping-spend.aggregate.ts: 'reserves a session only while spent and reserved stay under the monthly cap', 'settles only a session it reserved', 'counts only a cost of zero or more', and 'next month once the cap is spent, else once reserved sessions may have settled'. The $0.25 is a twentieth of the cap per line, in the same file.",
    limits:
      'One month, a cap of $1, and sessions priced in the order they were reserved.',
  },
  owns: [
    'src/contexts/maintenance/domain/aggregates/grouping-spend.aggregate.ts#GroupingSpend.reserve',
    'src/contexts/maintenance/domain/aggregates/grouping-spend.aggregate.ts#GroupingSpend.settled',
    'src/contexts/maintenance/domain/aggregates/grouping-spend.aggregate.ts#GroupingSpend.charged',
    'src/contexts/maintenance/domain/aggregates/grouping-spend.aggregate.ts#GroupingSpend.atEstimate',
    'src/contexts/maintenance/domain/aggregates/grouping-spend.aggregate.ts#GroupingSpend.allows',
    'src/contexts/maintenance/domain/aggregates/grouping-spend.aggregate.ts#GroupingSpend.spent',
    'src/contexts/maintenance/domain/aggregates/grouping-spend.aggregate.ts#GroupingSpend.heldUntil',
    'src/contexts/maintenance/domain/aggregates/grouping-spend.aggregate.ts#nextMonthStart',
  ],
  // Every history starts with a reservation: before one, every step but it is refused. Five fill the cap.
  histories: [
    ...sequences(STEPS, 4),
    ...sequences(STEPS, 2).map((rest) => [
      ...Array.from({ length: 4 }, () => 'reserve' as const),
      ...rest,
    ]),
  ],
  label: (steps) => steps.join('; ') || 'nothing',
  resolve: (steps) => steps,
  model: (steps) => {
    let spent = 0;
    let reserved = 0;
    let priced = 0;
    let unpriced = 0;
    let estimated = 0;
    const refused: number[] = [];

    for (const [index, step] of steps.entries()) {
      if (step === 'reserve again' && reserved > 0) {
        continue;
      }
      if (step === 'reserve' || step === 'reserve again') {
        if (spent + reserved * ESTIMATE < CAP) {
          reserved += 1;
        } else {
          refused.push(index);
        }
        continue;
      }

      const adds = step === 'price unknown' ? null : CHARGES[step].adds;

      if (reserved === 0 || adds === null) {
        refused.push(index);
        continue;
      }

      spent += adds;
      reserved -= 1;
      priced += 1;
      unpriced += UNPRICED.includes(step) ? 1 : 0;
      estimated += step === 'an estimate' ? 1 : 0;
    }

    return {
      refused,
      spent,
      reserved,
      priced,
      unpriced,
      estimated,
      open: spent + reserved * ESTIMATE < CAP,
      heldUntil: spent >= CAP ? NEXT_MONTH : IN_TEN_MINUTES,
    };
  },
  driver: noting((steps, observe) => {
    const refused: number[] = [];
    let spend = GroupingSpend.none({
      teamId: TeamId.of('team_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      at: NOW,
    });

    for (const [index, step] of steps.entries()) {
      const oldest = spend.reserved[0] ?? 'none';

      try {
        if (step === 'reserve') {
          spend = spend.reserve(`session_${index}`, CAP);
        } else if (step === 'reserve again') {
          spend = spend.reserve(spend.reserved[0] ?? `session_${index}`, CAP);
        } else if (step === 'price unknown') {
          spend = spend.settled('elsewhere', ESTIMATED);
        } else {
          spend = spend.settled(oldest, CHARGES[step].charge);
        }
      } catch {
        refused.push(index);
      }
    }

    observe('spend', {
      refused,
      spent: spend.spentUsd,
      reserved: spend.reserved.length,
      priced: spend.sessions,
      unpriced: spend.unpriced,
      estimated: spend.estimated,
      open: spend.allows(CAP),
      heldUntil: spend.heldUntil(CAP, NOW).toISOString(),
    });
    observe('next month', nextMonthStart(NOW).toISOString());
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'next month',
      'the first of the next month',
      seen(observations, 'next month'),
      NEXT_MONTH,
    ) ??
    differs(
      'spend',
      'reserved and priced within the cap',
      seen(observations, 'spend'),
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
      name: 'the month is another',
      law: 'the first of the next month',
      history: { enumerated: 1 },
      corrupt: saying('next month', '2027-02-01T00:00:00.000Z'),
    },
    {
      name: 'nothing is told',
      law: 'reserved and priced within the cap',
      history: { enumerated: 1 },
      corrupt: saying('spend', 'nothing'),
    },
  ],
});
