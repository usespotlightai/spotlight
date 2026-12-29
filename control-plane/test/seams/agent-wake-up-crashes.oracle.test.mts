// A server dies while it wakes Juno, at any moment, or does what it did once more. Another one goes on. What is lost?
//
//   task 1 ends, and the server dies after it reserved money for it    // → goes once, with one reservation
//   its run ends, and the server dies before the next one goes    // → the next one goes
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import {
  TURN_STEPS,
  Turning,
  type Turns,
  type TurnStep,
  turnsOf,
} from './agent-wake-up-turns';
import { ServerDied } from './agent-work-in-memory';
import { noting, saying, seen, sequences } from './histories';

// Those of three things begin with work, as the others only repeat what two show.
const HISTORIES: readonly (readonly TurnStep[])[] = [
  ...sequences(TURN_STEPS, 2),
  ...TURN_STEPS.flatMap((second) =>
    TURN_STEPS.map((third) => ['task 1 ends', second, third] as const),
  ),
];

// Once a run was paid, a reservation that nobody remembers would leave no room for the next look at it.
// Of the $2, $0.50 are kept for questions of tasks.
const CEILING = 2;

const COST = 0.6;

const lived = async (
  juno: Turning,
  steps: readonly TurnStep[],
): Promise<Turns> => {
  for (const step of steps) {
    await juno.happens(step);
    await juno.comesToRest();
  }

  return juno.turns;
};

// Once for each call of a repository: the server dies just before it.
const withDeaths = async (
  steps: readonly TurnStep[],
): Promise<readonly Turns[]> => {
  const all: Turns[] = [];

  for (let dies = 1; ; dies += 1) {
    const juno = new Turning(1, CEILING, COST);
    let calls = 0;

    juno.work.calling = () => {
      calls += 1;

      if (calls === dies) {
        throw new ServerDied(`Before call ${dies}`);
      }
    };

    const turns = await lived(juno, steps);

    if (calls < dies) {
      return all;
    }

    all.push(turns);
  }
};

const others = (all: readonly Turns[], expected: Turns): readonly Turns[] =>
  all.filter((each) => JSON.stringify(each) !== JSON.stringify(expected));

oracleProperty({
  id: 'agent-wake-up-crashes',
  law: {
    statement:
      'Wherever a server dies while it takes, lets go, ends or forgets the wake-ups of an agent, and when each event comes twice, it comes to the same as if nothing had happened: each goes once, none is lost, and each has one reservation.',
    authority:
      "The glossary of CONTRIBUTING.md on wake-up cause ('the same one wakes the agent once'). AdmitWakeUps: 'Changes nothing when none waits or one is in flight, so it can run again at any time.' The subscribers of the agents: 'Those that save several aggregates, one transaction for each, set callsOut and can run again.'",
    limits:
      'One death for each history, and room for a single reservation after the first run was paid, before a call of a repository. Another server takes the event over before anything else happens. What happens in between is the rule of agent-wake-ups-meanwhile.',
  },
  owns: [
    'src/contexts/agents/application/services/admit-wake-ups.service.ts#AdmitWakeUps.next',
    'src/contexts/agents/application/services/request-wake-ups.service.ts#RequestWakeUps.request',
    'src/contexts/agents/application/services/run-charges.service.ts#RunCharges.close',
    'src/contexts/agents/application/services/forget-agents.service.ts#ForgetAgents.wakeUpsOf',
    'src/contexts/agents/application/services/forget-agents.service.ts#ForgetAgents.spendingOf',
  ],
  histories: HISTORIES,
  label: (steps) => steps.join(', ') || 'nothing happens',
  resolve: (steps: readonly TurnStep[]) => steps,
  model: turnsOf,
  driver: noting(async (steps, observe) => {
    observe('after a death', others(await withDeaths(steps), turnsOf(steps)));
    observe('told twice', await lived(new Turning(2, CEILING, COST), steps));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'after a death',
      'a death changes nothing',
      seen(observations, 'after a death'),
      [],
    ) ??
    differs(
      'told twice',
      'news that comes twice changes nothing',
      seen(observations, 'told twice'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'one is lost',
      law: 'a death changes nothing',
      history: { enumerated: 1 },
      corrupt: saying('after a death', [turnsOf([])]),
    },
    {
      name: 'nothing became of it',
      law: 'news that comes twice changes nothing',
      history: { enumerated: 0 },
      corrupt: saying('told twice', null),
    },
  ],
});
