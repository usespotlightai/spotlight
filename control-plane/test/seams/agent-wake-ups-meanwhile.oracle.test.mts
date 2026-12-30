// While a server deals with one thing about Juno, something else happens on another one. Is anything lost, or done twice?
//
//   task 1 ends, and before it goes a person tags Juno in a private chat    // → the person first, then task 1
//   task 1 ends, and before it goes somebody pauses Juno    // → it goes, or it is refused: it is never forgotten
//   its run ends, and meanwhile task 2 ends    // → task 2 goes
//   task 2 ends, and meanwhile the run in progress ends    // → task 2 goes
//   paused, with task 2 behind its run: that run ends, and meanwhile a person tags Juno    // → goes for the person
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import {
  CLOSED,
  closedBy,
  fatesOf,
  isOccurrence,
  type Occurrence,
  TURN_STEPS,
  Turning,
  type Turns,
  type TurnStep,
} from './agent-wake-up-turns';
import { noting, saying, seen, sequences } from './histories';

interface History {
  readonly before: readonly TurnStep[];
  readonly first: TurnStep;
  readonly meanwhile: TurnStep;
  /** Whether the other server also does all that follows from it, or only the first. */
  readonly follows: boolean;
}

// Asleep, at one thing, or at work with something behind it, which a pause refuses.
const BEFORE: readonly (readonly TurnStep[])[] = [
  ...sequences(TURN_STEPS, 1),
  ...TURN_STEPS.map((each) => ['task 1 ends', each] as const),
  ['task 1 ends', 'task 2 ends', 'somebody pauses it'],
];

const HISTORIES: readonly History[] = BEFORE.flatMap((before) =>
  TURN_STEPS.flatMap((first) =>
    TURN_STEPS.flatMap((meanwhile) =>
      [false, true].map((follows) => ({ before, first, meanwhile, follows })),
    ),
  ),
);

interface Came {
  readonly atOnce: Turns;
  readonly atLast: Turns;
}

const stepsOf = ({
  before,
  first,
  meanwhile,
}: History): readonly TurnStep[] => [...before, first, meanwhile];

// Once for each moment at which another server could come between.
const cameTo = async (history: History): Promise<readonly Came[]> => {
  const all: Came[] = [];

  for (let at = 1; ; at += 1) {
    const juno = new Turning();
    let moments = 0;

    for (const step of history.before) {
      await juno.happens(step);
      await juno.comesToRest();
    }

    juno.work.between = async () => {
      moments += 1;

      if (moments === at) {
        juno.work.between = async () => {};
        await juno.happens(history.meanwhile);

        if (history.follows) {
          await juno.comesToRest();
        }
      }
    };
    await juno.happens(history.first);
    await juno.comesToRest();

    if (moments < at) {
      return all;
    }

    const atOnce = juno.turns;

    // Each run ends, until nothing waits.
    for (let left = 6; left > 0 && juno.turns.working; left -= 1) {
      await juno.happens('its run ends');
      await juno.comesToRest();
    }

    all.push({ atOnce, atLast: juno.turns });
  }
};

const occurrencesIn = (history: History): readonly Occurrence[] => [
  ...new Set(stepsOf(history).filter(isOccurrence)),
];

const isForAPerson = (each: Occurrence): boolean => each.startsWith('a person');

const wentInVain = (fates: readonly string[]): number =>
  fates.filter((fate, at) => fate === CLOSED && fates[at - 1] === 'goes')
    .length;

// What is wrong with it, in words. It is judged by what must be so in every order, not by one order.
const wrongIn = (history: History, came: Came): readonly string[] => {
  const steps = stepsOf(history);
  const isGone = steps.includes('somebody deletes it');
  const { atOnce, atLast } = came;
  const asked = steps.filter(isOccurrence);
  const taken = atOnce.answers.filter((each) => each === 'waiting').length;
  const wrong: string[] = [];

  if (!atOnce.working && atOnce.waiting > 0) {
    wrong.push('one waits while nothing works');
  }

  if (atLast.waiting > 0 || atLast.working) {
    wrong.push('one still waits once every run ended');
  }

  if (atLast.reserved > 0) {
    wrong.push('money stays reserved once every run ended');
  }

  if (atOnce.answers.length !== asked.length) {
    wrong.push('somebody has no answer');
  }

  // The agent may sleep on for a question that was closed, and the same question can wake it again after that.
  const closed = new Set(steps.map(closedBy));

  for (const each of occurrencesIn(history)) {
    const fates = fatesOf(atLast, each);
    const goes =
      fates.filter((fate) => fate === 'goes').length -
      // One that went, and was cancelled before it had a run.
      wentInVain(fates);
    const refused = fates.filter((fate) => fate.startsWith('refused')).length;

    if (!isGone && goes + refused > 1) {
      wrong.push(`${each}: has more than one turn`);
    }

    if (isForAPerson(each) && (refused > 0 || (!isGone && goes !== 1))) {
      wrong.push(`${each}: the person has no answer`);
    }

    if (
      !steps.includes('somebody pauses it') &&
      !isGone &&
      !closed.has(each) &&
      goes !== 1
    ) {
      wrong.push(`${each}: is lost`);
    }
  }

  // Each that was taken has an end of its own.
  const known = occurrencesIn(history).filter(
    (each) => closed.has(each) || fatesOf(atLast, each).length > 0,
  ).length;

  if (known < new Set(asked).size && taken === asked.length) {
    wrong.push('one was taken and nobody hears of it again');
  }

  return wrong;
};

oracleProperty({
  id: 'agent-wake-ups-meanwhile',
  law: {
    statement:
      'Whatever another server does while one deals with the wake-ups of an agent, each occurrence that was taken has one turn, or is refused or cancelled, and none is forgotten but a question that was closed. Nothing waits while nothing works. A person is always answered, unless the agent is gone. No money stays reserved once every run has ended and its price is known.',
    authority:
      "The glossary of CONTRIBUTING.md on wake-up and wake-up cause. WakeUpAdmission: 'What a person asked for goes first, and neither a pause nor the ceiling holds it back.' AdmitWakeUps: 'When that changed, or another one goes next, it looks again.' The wake-up repository: 'Until the transaction ends, no other wake-up of the agent is requested or admitted.'",
    limits:
      'The other server does all of its part between two calls of the first, never inside a transaction of it: agent-wake-up-races asks the database for that. A pause in the moment in which a wake-up goes can come too late for it. The ceiling is far away: agent-wake-up-room brings it near.',
  },
  owns: [
    'src/contexts/agents/application/services/admit-wake-ups.service.ts#AdmitWakeUps.next',
    'src/contexts/agents/application/services/request-wake-ups.service.ts#RequestWakeUps.request',
  ],
  histories: HISTORIES,
  label: ({ before, first, meanwhile, follows }) =>
    `${[...before, first].join(', ')}, and meanwhile ${meanwhile}${follows ? ' and what follows' : ''}`,
  resolve: (history: History) => history,
  model: () => [] as const,
  driver: noting(async (history, observe) => {
    const all = await cameTo(history);

    observe('wrong', [
      ...new Set(all.flatMap((each) => wrongIn(history, each))),
    ]);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'wrong',
      'none is lost, and none has two turns',
      seen(observations, 'wrong'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'one is lost',
      law: 'none is lost, and none has two turns',
      history: { enumerated: 0 },
      corrupt: saying('wrong', ['task 1 ends: is lost']),
    },
  ],
});
