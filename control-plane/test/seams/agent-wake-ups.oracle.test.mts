// Things wake Juno while it works, while it is paused and once it is gone. What does it wake up for, and in which order?
//
//   task 1 ends, task 2 ends, a person tags it in a private chat, its run ends
//       // → goes for task 1, then for the person, while task 2 waits
//   task 1 ends, task 2 ends, a person tags it, its run ends    // → then goes for task 2 and the person together
//   task 1 ends, its plan in a private chat comes due, a task asks it, its run ends
//       // → then goes for the question, and beside it for the plan
//   task 1 ends, a task asks it, a person tags it in a private chat, its run ends    // → then goes for the person
//   task 1 ends, a task completes, a task asks it, its run ends    // → then goes for the question alone, while the look back waits
//   task 1 ends, a task asks it aside, another task asks it aside, a task asks it
//       // → goes for the first two questions at once, while the one for the main chat waits for its place
//   four tasks ask it aside, task 1 ends    // → goes for three of them and for task 1, while the fourth question waits
//   three tasks ask it aside, a task asks it, task 1 ends, the question of a task is closed    // → then goes for task 1
//   task 1 ends, somebody pauses it, a person tags it, its run ends    // → goes for the person
//   task 1 ends, task 2 ends, somebody pauses it, its run ends    // → task 2 is refused
//   task 1 ends, task 1 ends    // → goes once
//   task 1 ends, a task asks it, the question of a task is closed, its run ends    // → goes for nothing more
//   task 1 ends, task 2 ends, a task asks it, the question of a task is closed, its run ends    // → goes for task 2 alone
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

// All that can come up while it works, three at a time, until each had its turn.
const WAITING: readonly TurnStep[] = [
  'task 2 ends',
  'its plan in a private chat comes due',
  'a task completes',
  'another task completes',
  'a task asks it',
  'a task from a private chat asks it',
  'a task from a thread asks it',
  'a task asks it aside',
  'another task asks it aside',
  'a person tags it',
  'a person tags it in a private chat',
];

// What goes beside each other, and what has to wait although a lane is free.
const BESIDE: readonly TurnStep[] = [
  'task 1 ends',
  'its plan in a private chat comes due',
  'a task completes',
  'a task asks it',
  'a task from a private chat asks it',
  'a fourth task asks it aside',
  'a person tags it',
  'a person tags it in a private chat',
  'its run ends',
  'its newest run ends',
  'the question of a task is closed',
  'somebody pauses it',
  'somebody deletes it',
];

const THREE_QUESTIONS: readonly TurnStep[] = [
  'a task asks it aside',
  'another task asks it aside',
  'a third task asks it aside',
];

const HISTORIES = [
  ...upToFourSteps(TURN_STEPS, ASLEEP, afterTurn),
  ...sequences(TURN_STEPS, 2).map((rest) => [...REFUSED, ...rest]),
  ...[
    THREE_QUESTIONS,
    THREE_QUESTIONS.slice(0, 2),
    ['a task asks it', ...THREE_QUESTIONS.slice(0, 2)] as const,
    ['task 1 ends', ...THREE_QUESTIONS] as const,
  ].flatMap((before) =>
    sequences(BESIDE, 3).map((rest): readonly TurnStep[] => [
      ...before,
      ...rest,
    ]),
  ),
  ...sequences(WAITING, 3).map((meanwhile): readonly TurnStep[] => [
    'task 1 ends',
    ...meanwhile,
    'its run ends',
    'its run ends',
    'its run ends',
  ]),
];

oracleProperty({
  id: 'agent-wake-ups',
  law: {
    statement:
      'Each occurrence wakes an agent once at most, however often somebody says it, and whatever became of it. At most three questions of tasks are worked on at once, and beside them one other thing. In one place there is one at a time. What a person asked for together with a question goes as a question, and as the one other thing only when three questions are worked on. So neither do questions hold back the other work, nor does that hold back a question. What can’t go yet waits, and joins what waits in the same place. A question that is asked aside has a place of its own, so nothing about anything else joins it. The next is one that a person asked for, else one with a question of a task, else any other, and a look back at completed tasks last. Of several such it is the oldest. One that waits keeps its place from those after it. What shares a wake-up with a question goes with it, but a look back shares none with other work. A paused agent starts nothing by itself: it does not take what comes, except a look back, and what waited is refused as its turn comes, but it answers people. An agent that is gone takes nothing, and all that was open is cancelled. A question that is closed while it waits wakes the agent no more: it leaves its wake-up, which goes on for its other causes or is cancelled, and when it comes again it wakes the agent again. Closing one that the agent works on, or that was refused, changes nothing. Its name changes nothing. A wake-up whose run ended unheard lapses after two hours, and the next one goes.',
    authority:
      "The glossary of CONTRIBUTING.md on wake-up ('An agent works on three questions of tasks at once, and on one other thing beside them, but on one in each chat'), wake-up cause ('Its key names the occurrence, so the same one wakes the agent once. Causes that come while a wake-up waits join it.') and standing ('It answers people in every case'). WakeUp.queueFor: 'What waits in the same queue wakes the agent as one.' WakeUpPlace.question: 'Each question of a task has a place of its own, so that nothing about anything else joins what waits there.' WakeUpAdmission: 'What a person asked for goes first, and neither a pause nor the ceiling holds it back.' WakeUpAdmission.nextOf: 'What a person asked for goes first, then a question of a task, then the rest, and a look back last.' WakeUpAdmission.nextOf: 'One that has to wait keeps its place from those after it.' WakeUp.join: 'cannot look back in the same run as other work'. WakeUpAdmission.turnsAway: 'A look back waits for its turn, so that whoever hears of its refusal hears why.' The owner’s plan for reliable agents, part 3a, of 2026-12-29: a waiting wake-up whose only question is closed is cancelled, and one with several causes only loses that question. The specs: 'goes with its agent without telling anybody more', 'gives up after two hours on a wake-up that has no run, or whose run ended'.",
    limits:
      'Fourteen occurrences in seven places, one server, the age of a wake-up as the time at which it began to wait and not that of a question that joined it later, a ceiling that is far away, and events that come at once. What is closed after it went and before it has a run is in agent-closed-questions. What a person tags after a wake-up went waits for the next one. Whether a run in progress takes it is the rule of the chat.',
  },
  owns: [
    'src/contexts/agents/domain/aggregates/wake-up.aggregate.ts#WakeUp.join',
    'src/contexts/agents/domain/aggregates/wake-up.aggregate.ts#WakeUp.admit',
    'src/contexts/agents/domain/aggregates/wake-up.aggregate.ts#WakeUp.refuse',
    'src/contexts/agents/domain/aggregates/wake-up.aggregate.ts#WakeUp.end',
    'src/contexts/agents/domain/aggregates/wake-up.aggregate.ts#WakeUp.lapse',
    'src/contexts/agents/domain/aggregates/wake-up.aggregate.ts#WakeUp.cancel',
    'src/contexts/agents/domain/aggregates/wake-up.aggregate.ts#WakeUp.questionClosed',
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
