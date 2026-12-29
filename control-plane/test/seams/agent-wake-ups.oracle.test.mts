// Things wake Juno while it works, while it is paused and once it is gone. What does it wake up for, and in which order?
//
//   task 1 ends, task 2 ends, a person tags it in a private chat, its run ends
//       // → goes for task 1, then for the person, while task 2 waits
//   task 1 ends, task 2 ends, a person tags it, its run ends    // → then goes for task 2 and the person together
//   task 1 ends, somebody pauses it, a person tags it, its run ends    // → goes for the person
//   task 1 ends, task 2 ends, somebody pauses it, its run ends    // → task 2 is refused
//   task 1 ends, task 1 ends    // → goes once
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import {
  afterTurn,
  ASLEEP,
  TURN_STEPS,
  Turning,
  type TurnStep,
  turnsOf,
} from './agent-wake-up-turns';
import { noting, saying, seen, sequences, upToFourSteps } from './histories';

// Task 2 was refused. Who says it again hears so.
const REFUSED: readonly TurnStep[] = [
  'task 1 ends',
  'task 2 ends',
  'somebody pauses it',
  'its run ends',
];

const HISTORIES = [
  ...upToFourSteps(TURN_STEPS, ASLEEP, afterTurn),
  ...sequences(TURN_STEPS, 2).map((rest) => [...REFUSED, ...rest]),
];

oracleProperty({
  id: 'agent-wake-ups',
  law: {
    statement:
      'Each occurrence wakes an agent once at most, however often somebody says it, and whatever became of it. One wake-up works at a time. What comes meanwhile waits, and joins what waits in the same place. The next is one that a person asked for, else the oldest. A paused agent starts nothing by itself: it does not take what comes, and what waited is refused as its turn comes, but it answers people. An agent that is gone takes nothing, and all that was open is cancelled. Its name changes nothing. A wake-up whose run ended unheard lapses after two hours, and the next one goes.',
    authority:
      "The glossary of CONTRIBUTING.md on wake-up ('waits until no other wake-up of the agent is in flight'), wake-up cause ('Its key names the occurrence, so the same one wakes the agent once. Causes that come while a wake-up waits join it.') and standing ('It answers people in every case'). WakeUpPlace: 'Those of one place wait as one.' WakeUpAdmission: 'What a person asked for goes first, and neither a pause nor the ceiling holds it back.' The specs: 'goes with its agent without telling anybody more', 'gives up after two hours on a wake-up that has no run, or whose run ended'.",
    limits:
      'Five occurrences in two places, one server, a ceiling that is far away, and events that come at once. What a person tags after a wake-up went waits for the next one. Whether a run in progress takes it is the rule of the chat.',
  },
  owns: [
    'src/contexts/agents/domain/aggregates/wake-up.aggregate.ts#WakeUp.join',
    'src/contexts/agents/domain/aggregates/wake-up.aggregate.ts#WakeUp.admit',
    'src/contexts/agents/domain/aggregates/wake-up.aggregate.ts#WakeUp.refuse',
    'src/contexts/agents/domain/aggregates/wake-up.aggregate.ts#WakeUp.end',
    'src/contexts/agents/domain/aggregates/wake-up.aggregate.ts#WakeUp.lapse',
    'src/contexts/agents/domain/aggregates/wake-up.aggregate.ts#WakeUp.cancel',
    'src/contexts/agents/domain/services/wake-up-admission.ts#WakeUpAdmission.nextOf',
    'src/contexts/agents/domain/services/wake-up-admission.ts#WakeUpAdmission.refusal',
    'src/contexts/agents/application/services/request-wake-ups.service.ts#RequestWakeUps.request',
    'src/contexts/agents/application/services/admit-wake-ups.service.ts#AdmitWakeUps.next',
    'src/contexts/agents/application/services/forget-agents.service.ts#ForgetAgents.wakeUpsOf',
  ],
  histories: HISTORIES,
  label: (steps) => steps.join(', ') || 'nothing happens',
  resolve: (steps: readonly TurnStep[]) => steps,
  model: turnsOf,
  driver: noting(async (steps, observe) => {
    const juno = new Turning();

    for (const step of steps) {
      await juno.happens(step);
      await juno.comesToRest();
    }

    observe('turns', juno.turns);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'turns',
      'each occurrence has its one turn',
      seen(observations, 'turns'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'one goes twice',
      law: 'each occurrence has its one turn',
      history: {
        enumerated: HISTORIES.findIndex(
          (steps) => steps.join() === 'task 1 ends',
        ),
      },
      corrupt: saying('turns', {
        ...turnsOf(['task 1 ends']),
        said: ['goes in main: task 1 ends', 'goes in main: task 1 ends'],
      }),
    },
  ],
});
