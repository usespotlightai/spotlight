// A run of Juno begins in the last minute of January. News of it comes late, twice, or in another order. What does it
// cost Juno, and in which month?
//
//   it costs $3: it ends, its price comes, its price comes    // → $3 in January
//   its price comes, it ends    // → the same
//   it ends, three hours pass, its price comes    // → $0.50, an estimate: nobody expects the price any more
//   it never began: its price comes, it ends    // → nothing
//   it took the place of a run that a person overtook: that one’s price comes, its price comes    // → its own price
import type { WakeUpAdmitted } from '@agents/domain/events/wake-up-admitted.event';
import type { WakeUpLapsed } from '@agents/domain/events/wake-up-lapsed.event';
import { lastOf } from '@shared-kernel/domain/item-at';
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
  'an hour passes',
  'three hours pass',
] as const;

type News = (typeof NEWS)[number] | 'the overtaken run’s price comes';

interface History {
  readonly of: 'a wake-up' | 'a chat';
  readonly life:
    | 'began'
    | 'never began'
    | 'began after an overtaken one'
    | 'was never started';
  readonly price: Price;
  readonly news: readonly News[];
}

const PRICE_NAMES = Object.keys(PRICES).filter(
  (each): each is Price => each in PRICES,
);

/** In minutes. */
const PASSES: Readonly<Partial<Record<News, number>>> = {
  'a minute passes': 1,
  'an hour passes': 60,
  'three hours pass': 181,
};

const TIMES = [
  'a minute passes',
  'an hour passes',
  'three hours pass',
] as const;

const isOver = (each: News): boolean =>
  each === 'it ends' || each === 'its price comes';

// The upkeep looks between the end and the price of a run that was let go more than three hours ago, and that ended less
// than three hours ago.
const isGivenUpEarly = (news: readonly News[]): boolean => {
  let now = 0;
  let endedAt: number | null = null;

  for (const each of news) {
    if (each === 'its price comes') {
      return false;
    }

    if (each === 'it ends') {
      endedAt ??= now;
    }

    now += PASSES[each] ?? 0;

    if (
      each in PASSES &&
      endedAt !== null &&
      now > 3 * 60 &&
      now - endedAt < 3 * 60
    ) {
      return true;
    }
  }

  return false;
};

const HISTORIES: readonly History[] = [
  ...(['a wake-up', 'a chat'] as const).flatMap((of) =>
    sequences(NEWS, 4).flatMap((news) => [
      ...(isGivenUpEarly(news) ? [] : PRICE_NAMES).map((price) => ({
        of,
        life: 'began' as const,
        price,
        news,
      })),
      { of, life: 'never began' as const, price: '$3' as const, news },
    ]),
  ),
  ...sequences([...NEWS, 'the overtaken run’s price comes'] as const, 4)
    .filter((news) => !isGivenUpEarly(news))
    .map((news) => ({
      of: 'a wake-up' as const,
      life: 'began after an overtaken one' as const,
      price: '$3' as const,
      news,
    })),
  ...sequences(TIMES, 4).map((news) => ({
    of: 'a wake-up' as const,
    life: 'was never started' as const,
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

interface Owed {
  readonly charges: readonly Charge[];
  /** Whether a run had begun, as the wake-up says that lapses. Null: it does not lapse. */
  readonly lapsed: boolean | null;
}

const mustCost = ({ of, life, price, news }: History): Owed => {
  const charges: Charge[] = [];
  let now = 0;
  let endedAt: number | null = null;
  let isOpen = of === 'a wake-up';
  let lapsed: boolean | null = null;

  for (const each of [...news, ...AT_LAST]) {
    const before = lastOf(charges) ?? 'reserved';
    const wasOpen = isOpen;
    const looks = each in PASSES;

    now += PASSES[each] ?? 0;

    if (life !== 'was never started' && isOver(each)) {
      endedAt ??= now;
    }

    // An end that nobody heard of, or a run that never came: the upkeep gives up on the wake-up.
    if (
      looks &&
      isOpen &&
      now > 2 * 60 &&
      (endedAt !== null || life === 'was never started')
    ) {
      isOpen = false;
      lapsed = life === 'began' || life === 'began after an overtaken one';
    }

    if (life !== 'was never started' && each === 'it ends') {
      isOpen = false;
    }

    const isOverdue = looks && now > 3 * 60;

    const next = (): Charge => {
      if (life === 'was never started') {
        return isOpen ? before : 'none';
      }

      if (life === 'never began') {
        // While its wake-up is open, another run may still take its place.
        const isHeard = each === 'its price comes' || wasOpen || isOverdue;

        return isHeard && !isOpen && endedAt !== null ? 'none' : before;
      }

      if (before !== 'reserved') {
        return before;
      }

      return each === 'its price comes'
        ? COSTS[price]
        : isOverdue && endedAt !== null
          ? COSTS['nobody knows what']
          : before;
    };

    charges.push(next());
  }

  return { charges, lapsed };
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
    'an hour passes': async () => {
      work.now = new Date(work.now.getTime() + HOUR);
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

  if (life !== 'was never started') {
    work.runIs('run_1', { started: began, ended: false });
    await starts('run_1');
  }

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
    'lapsed',
    work.told.flatMap((each) =>
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      each.kind === 'wake-up.lapsed' ? [(each as WakeUpLapsed).began] : [],
    ),
  );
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
      'However often and in whatever order news of a run comes, its agent is charged for it once, in the month in which the run was let go. It is charged the price, or at least $0.50 when a part of the price is unknown, and that amount stays. When no price comes for three hours after its end, it is charged $0.50. A run that never began costs nothing once its wake-up is over. A wake-up lapses two hours after its run was started when that run ended unheard or never came, and says whether a run had begun. The run that it replaced changes nothing. That there is room again is told once.',
    authority:
      "RunCharges: 'Charges an agent for what it does by itself: first a reservation, then the price of the run.' AgentSpend: 'The same one is reserved once', 'A part without a price costs at least what was reserved', 'Gives the reservation back, because no run ever began.' The agent-spend repository: 'A settled price stays as it is.' The specs: 'charges what was reserved when no price came for three hours'. The glossary of CONTRIBUTING.md on agent charge.",
    limits:
      'One run at a time. The upkeep looks each time that time passes. Left out, as it does not hold yet: a run that was let go more than three hours ago is charged $0.50 when the upkeep looks between its end and its price, however short that is, and the price is lost. Left out for the same reason: a run that had begun, went back to the queue and was overtaken there by a person. Its wake-up gets a second run, and only the first price counts.',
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
      expected.charges,
    ) ??
    differs(
      'lapsed',
      'a wake-up that lapses says whether a run had begun',
      seen(observations, 'lapsed'),
      expected.lapsed === null ? [] : [expected.lapsed],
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
      lastOf(expected.charges) === 'reserved' ? 0 : 1,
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
      name: 'one lapses that ended',
      law: 'a wake-up that lapses says whether a run had begun',
      history: { enumerated: 0 },
      corrupt: saying('lapsed', [true]),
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
