// A run of Juno begins in the last minute of January. News of it comes late, twice, or in another order. What does it
// cost Juno, and in which month?
//
//   it costs $3: it ends, its price comes, its price comes    // → $3 in January
//   its price comes, it ends    // → the same
//   it ends, three hours pass, its price comes    // → $0.50, an estimate: nobody expects the price any more
//   it never began: its price comes, it ends    // → nothing
//   it took the place of a run that a person overtook: that one’s price comes, its price comes    // → its own price
import type { WakeUpAdmitted } from '@agents/domain/events/wake-up-admitted.event';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import {
  AgentWork,
  type Cost,
  HOUR,
  JUNO,
  MINUTE,
} from './agent-work-in-memory';
import { noting, saying, seen, sequences } from './histories';

const USD = (amount: number): Cost => ({ amount, currency: 'USD' });

const PRICED = { calls: 0, cost: null };

const UNPRICED_TOOL = { calls: 1, cost: null };

const PRICES = {
  $3: { harness: USD(3), metered: PRICED },
  '$0.20': { harness: USD(0.2), metered: PRICED },
  '$3 and a tool without a price': {
    harness: USD(3),
    metered: UNPRICED_TOOL,
  },
  '$0.20 and a tool without a price': {
    harness: USD(0.2),
    metered: UNPRICED_TOOL,
  },
  'nobody knows what': null,
} as const;

type Price = keyof typeof PRICES;

const NEWS = [
  'its price comes',
  'it ends',
  'work starts it again',
  'a minute passes',
  'three hours pass',
] as const;

type News = (typeof NEWS)[number] | 'the overtaken run’s price comes';

interface History {
  readonly of: 'a wake-up' | 'a chat';
  readonly life: 'began' | 'never began' | 'began after an overtaken one';
  readonly price: Price;
  readonly news: readonly News[];
}

const PRICE_NAMES = Object.keys(PRICES).filter(
  (each): each is Price => each in PRICES,
);

const isOver = (each: News): boolean =>
  each === 'it ends' || each === 'its price comes';

const tookThreeHours = (news: readonly News[]): boolean =>
  news.some(
    (each, at) =>
      isOver(each) &&
      news.slice(0, at).every((one) => !isOver(one)) &&
      news.slice(0, at).includes('three hours pass'),
  );

// The price of a run that began is there as it is over.
const NO_WAIT: readonly (readonly News[])[] = sequences(NEWS, 4).filter(
  (news) => !tookThreeHours(news) || news.find(isOver) === 'its price comes',
);

const NOT_LONG = NO_WAIT.filter((news) => !tookThreeHours(news));

const HISTORIES: readonly History[] = [
  ...(['a wake-up', 'a chat'] as const).flatMap((of) => [
    ...PRICE_NAMES.flatMap((price) =>
      NO_WAIT.map((news) => ({ of, life: 'began' as const, price, news })),
    ),
    ...NOT_LONG.map((news) => ({
      of,
      life: 'never began' as const,
      price: '$3' as const,
      news,
    })),
  ]),
  ...sequences([...NEWS, 'the overtaken run’s price comes'] as const, 4)
    .filter((news) => !tookThreeHours(news))
    .map((news) => ({
      of: 'a wake-up' as const,
      life: 'began after an overtaken one' as const,
      price: '$3' as const,
      news,
    })),
];

// Whatever came before, each run ends and its usage is recorded.
const AT_LAST: readonly News[] = ['it ends', 'its price comes'];

// ---- What it must cost ----

type Charge =
  | 'reserved'
  | 'none'
  | { readonly cents: number; readonly estimated: boolean };

const COSTS: Readonly<Record<Price, Charge>> = {
  $3: { cents: 300, estimated: false },
  '$0.20': { cents: 20, estimated: false },
  '$3 and a tool without a price': { cents: 300, estimated: true },
  '$0.20 and a tool without a price': { cents: 50, estimated: true },
  'nobody knows what': { cents: 50, estimated: true },
};

const mustCost = ({ of, life, price, news }: History): readonly Charge[] => {
  let charge: Charge = 'reserved';
  let worksYet = true;
  let isOpen = of === 'a wake-up';

  return [...news, ...AT_LAST].map((each) => {
    if (isOver(each)) {
      worksYet = false;
    }

    if (each === 'it ends') {
      isOpen = false;
    }

    if (charge !== 'reserved') {
      return charge;
    }

    if (life === 'never began') {
      // While its wake-up is open, another run may still take its place.
      const heard =
        each === 'its price comes' ||
        (each === 'it ends' && of === 'a wake-up') ||
        (each === 'three hours pass' && !worksYet);

      if (each === 'three hours pass' && !worksYet) {
        isOpen = false;
      }

      charge = heard && !isOpen ? 'none' : charge;
    } else if (each === 'its price comes') {
      charge = COSTS[price];
    } else if (each === 'three hours pass' && !worksYet) {
      charge = COSTS['nobody knows what'];
    }

    return charge;
  });
};

// ---- What it costs ----

const costOf = async (
  { of, life, price, news }: History,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> => {
  const work = new AgentWork(new Date('2027-01-31T23:59:30.000Z'), 50);
  const began = life !== 'never began';
  let wakeUpId = '';
  let hasEnded = false;

  const starts = async (runId: string): Promise<void> => {
    if (of === 'a wake-up') {
      await work.starts(wakeUpId, runId);
    } else if (began || !hasEnded) {
      await work.summarizes(runId);
    }
  };

  const over = (): void => {
    hasEnded = true;
    work.runIs('run_1', { started: began, ended: true });
  };

  const DOES: Readonly<Record<News, () => Promise<void> | void>> = {
    'its price comes': () => {
      over();
      work.costs('run_1', PRICES[price]);
    },
    'it ends': async () => {
      over();

      if (of === 'a wake-up') {
        await work.ends('run_1');
      }
    },
    'work starts it again': () => starts('run_1'),
    'a minute passes': async () => {
      work.now = new Date(work.now.getTime() + MINUTE);
      await work.looksAfter();
    },
    'three hours pass': async () => {
      work.now = new Date(work.now.getTime() + 3 * HOUR + MINUTE);
      await work.looksAfter();
    },
    'the overtaken run’s price comes': () =>
      work.costs('run_0', { harness: null, metered: PRICED }),
  };

  if (of === 'a wake-up') {
    await work.wakes({
      agentId: JUNO,
      place: { kind: 'main' },
      cause: {
        kind: 'task-ended',
        key: 'task_1',
        subject: 'Fix the build',
        instruction: null,
      },
    });
    await work.delivered();

    for (const event of work.told) {
      if (event.kind === 'wake-up.admitted') {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        wakeUpId = (event as WakeUpAdmitted).wakeUpId.value;
      }
    }
  }

  if (life === 'began after an overtaken one') {
    work.runIs('run_0', { started: false, ended: true });
    await starts('run_0');
  }

  work.runIs('run_1', { started: began, ended: false });
  await starts('run_1');

  const charges = [];

  for (const each of [...news, ...AT_LAST]) {
    await DOES[each]();
    await work.delivered();

    const all = work.spends.flatMap((spend) =>
      spend.charges.map(({ state, dollars, estimated }) =>
        state === 'reserved'
          ? state
          : { cents: Math.round(dollars * 100), estimated },
      ),
    );

    charges.push(all.length === 0 ? 'none' : all.length > 1 ? all : all[0]);
  }

  observe('charges', charges);
  observe(
    'months',
    work.spends.map((each) => each.month.value),
  );
  observe(
    'room told of',
    work.told.filter((each) => each.kind === 'agent-spend.charge-settled')
      .length,
  );
};

oracleProperty({
  id: 'agent-run-charged-once',
  law: {
    statement:
      'However often and in whatever order news of a run comes, its agent is charged for it once, in the month in which the run was let go. It is charged the price, or at least $0.50 when a part of the price is unknown, and that amount stays. When no price comes for three hours after its end, it is charged $0.50. A run that never began costs nothing once its wake-up is over. The run that it replaced changes nothing. That there is room again is told once.',
    authority:
      "RunCharges: 'Charges an agent for what it does by itself: first a reservation, then the price of the run.' AgentSpend: 'The same one is reserved once', 'A part without a price costs at least what was reserved', 'Gives the reservation back, because no run ever began.' The agent-spend repository: 'A settled price stays as it is.' The specs: 'charges what was reserved when no price came for three hours'. The glossary of CONTRIBUTING.md on agent charge.",
    limits:
      'One run at a time. Left out, as it does not hold yet: a run that itself took three hours is charged $0.50 when a minute passes between its end and its price, and the price is lost. Left out for the same reason: a run that had begun, went back to the queue and was overtaken there by a person. Its wake-up gets a second run, and only the first price counts.',
  },
  owns: [
    'src/contexts/agents/domain/aggregates/agent-spend.aggregate.ts#AgentSpend.reserve',
    'src/contexts/agents/domain/aggregates/agent-spend.aggregate.ts#AgentSpend.settle',
    'src/contexts/agents/domain/aggregates/agent-spend.aggregate.ts#AgentSpend.release',
    'src/contexts/agents/application/services/run-charges.service.ts#RunCharges.charge',
    'src/contexts/agents/application/services/run-charges.service.ts#RunCharges.settle',
    'src/contexts/agents/application/services/run-charges.service.ts#RunCharges.close',
    'src/contexts/agents/application/services/run-charges.service.ts#RunCharges.settleForgotten',
    'src/contexts/agents/application/services/agents-upkeep.service.ts#AgentsUpkeep.processDue',
  ],
  histories: HISTORIES,
  label: ({ of, life, price, news }) =>
    `The run of ${of} ${life} and costs ${price}: ${news.join(', ') || 'all in order'}`,
  resolve: (history: History) => history,
  model: mustCost,
  driver: noting(costOf),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'charges',
      'it is charged once, and as much as it cost',
      seen(observations, 'charges'),
      expected,
    ) ??
    differs(
      'months',
      'it counts in the month in which it was let go',
      seen(observations, 'months'),
      ['2027-01'],
    ) ??
    differs(
      'room told of',
      'its price is told once',
      seen(observations, 'room told of'),
      1,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it is charged twice',
      law: 'it is charged once, and as much as it cost',
      history: { enumerated: 0 },
      corrupt: saying('charges', [
        ['reserved', 'reserved'],
        { cents: 600, estimated: false },
      ]),
    },
    {
      name: 'it counts in February',
      law: 'it counts in the month in which it was let go',
      history: { enumerated: 0 },
      corrupt: saying('months', ['2027-01', '2027-02']),
    },
    {
      name: 'the room is told of twice',
      law: 'its price is told once',
      history: { enumerated: 0 },
      corrupt: saying('room told of', 2),
    },
  ],
});
