import { lastOf } from '@shared-kernel/domain/item-at';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

// Juno may spend $2 a month on what it starts by itself. What does it start, and what does it come to?
//
//   something wakes it, a run ends at $1.20, something wakes it, a run ends at $1.20
//       // → starts twice, as $1.20 and $0.50 fit under $2. Then it has spent $2.40: the ceiling is reached
//   … something wakes it    // → not woken
//   … a month begins    // → goes on
//   something wakes it, its ceiling is $1, a person tags it, a run ends at $1.20
//       // → the ceiling is reached, and it answers the person all the same
//   three chats are summarized, something wakes it    // → starts, as four times $0.50 fit. A fifth would wait
import {
  MONEY_STEPS,
  type Money,
  type MoneyStep,
  lived,
  moneyOf,
} from './agent-money';
import { noting, saying, seen, sequences } from './histories';

const LATER: readonly (readonly MoneyStep[])[] = [
  ['something wakes it', 'a run ends at $1.20'],
  ['a chat is summarized', 'a chat is summarized', 'a chat is summarized'],
  ['something wakes it', 'a person tags it', 'something wakes it'],
];

const HISTORIES = [
  ...sequences(MONEY_STEPS, 4),
  ...LATER.flatMap((first) =>
    sequences(MONEY_STEPS, 3).map((rest) => [...first, ...rest]),
  ),
];

const isMoney = (value: unknown): value is Money =>
  typeof value === 'object' && value !== null && 'months' in value;

oracleProperty({
  id: 'agent-own-work-ceiling',
  law: {
    statement:
      'An agent starts something by itself only when what it spent this month, $0.50 for each run that it is charged for and that has no price yet, and $0.50 for this one fit under its ceiling. So it passes its ceiling only by what a run costs over its $0.50, for each that was open at its last start, and by what is charged after that start for summaries and for answers that other work had joined. It waits while only open runs take the room, and is refused once spent money does. A run counts in the month in which it was let go, at its price, or at $0.50 when nobody knows the price. An answer that nothing else joined counts nowhere. The team hears once per ceiling and month that it is reached, and each time that the agent goes on.',
    authority:
      "The glossary of CONTRIBUTING.md on agent charge ('a reservation of $0.50 until the price of the run is known'), standing ('It answers people in every case') and wake-up ('waits until no other wake-up of the agent is in flight and the ceiling has room'). MonthlyCeiling: 'What an agent may spend in a calendar month on work that nobody asked for'. CeilingReached: 'Told once for each ceiling.' CeilingLifted: 'somebody raised it, or a new month began'. AdmitWakeUps: 'The price of the run in flight brings it here again.'",
    limits:
      'One agent whose wake-ups share a place, one server, and news that comes at once and in order. A wake-up that waits for a price is looked at when a price comes, not when the ceiling is raised or a month begins, as that comment says. Summaries begin at the ceiling too, as somebody uses that chat. The upkeep runs as a month begins.',
  },
  owns: [
    'src/contexts/agents/domain/aggregates/agent-spend.aggregate.ts#AgentSpend.roomUnder',
    'src/contexts/agents/domain/aggregates/agent-spend.aggregate.ts#AgentSpend.weigh',
    'src/contexts/agents/domain/aggregates/agent-spend.aggregate.ts#AgentSpend.lift',
    'src/contexts/agents/domain/services/wake-up-admission.ts#WakeUpAdmission.room',
    'src/contexts/agents/application/services/admit-wake-ups.service.ts#AdmitWakeUps.next',
    'src/contexts/agents/application/services/run-charges.service.ts#RunCharges.charge',
    'src/contexts/agents/application/services/run-charges.service.ts#RunCharges.settle',
    'src/contexts/agents/application/services/agent-ceiling.service.ts#AgentCeiling.weigh',
    'src/contexts/agents/application/services/agent-ceiling.service.ts#AgentCeiling.stopping',
  ],
  histories: HISTORIES,
  label: (steps) => steps.join(', ') || 'nothing happens',
  resolve: (steps: readonly MoneyStep[]) => steps,
  model: moneyOf,
  driver: noting(async (steps, observe) => {
    observe('money', await lived(steps));
  }),
  check: (_history, observations, { money, most }): Verdict => {
    const came = seen(observations, 'money');
    const months = isMoney(came) ? came.months : [];
    const spent = lastOf(months)?.[0] ?? 0;

    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      differs(
        'money',
        'it passes its ceiling only by what open runs cost over $0.50, and by what others ask of it',
        most === null || spent <= most,
        true,
      ) ??
      differs('money', 'it starts, spends and tells so much', came, money) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing became of it',
      law: 'it starts, spends and tells so much',
      history: { enumerated: 0 },
      corrupt: saying('money', null),
    },
    {
      name: 'a start without room',
      law: 'it passes its ceiling only by what open runs cost over $0.50, and by what others ask of it',
      history: {
        enumerated: HISTORIES.findIndex(
          (steps) => steps.join() === 'something wakes it,a run ends at $1.20',
        ),
      },
      corrupt: saying('money', {
        said: ['starts by itself', 'starts by itself'],
        stopped: true,
        months: [[290, 0, false]],
      } satisfies Money),
    },
  ],
});
