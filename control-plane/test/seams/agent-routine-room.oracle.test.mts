// How many routines and follow-ups can Juno have?
//
//   49, and somebody plans one    // → planned
//   50, also of Terraform and paused ones, and somebody plans one    // → refused
//   49, and Terraform declares two more    // → the apply fails, and nothing changes
//   53, and Terraform declares as many as before, or fewer    // → done
//   50, one is cancelled or takes its one turn, and somebody plans one    // → planned
import { juno } from '@agents/application/services/agents-in-memory.fake-spec';
import { TooManyRoutinesError } from '@agents/domain/exceptions/too-many-routines.error';
import { JUNO } from '@agents/domain/woken-agent.fake-spec';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { ANN_ID, declaring, RoutinesOfJuno } from './agent-routines';
import { noting, saying, seen, sequences } from './histories';

const KINDS = [
  'routines',
  'paused routines',
  'routines of Terraform',
  'follow-ups in private',
] as const;

type Kind = (typeof KINDS)[number];

const STEPS = [
  'one is planned',
  'one is cancelled',
  'a follow-up is planned and takes its turn',
  'Terraform declares the same',
  'Terraform declares two more',
  'Terraform declares one fewer',
] as const;

type Step = (typeof STEPS)[number];

interface History {
  // Up to 25 of the first kind, and the rest of the second.
  readonly of: readonly [Kind, Kind];
  readonly many: number;
  readonly steps: readonly Step[];
}

const MOST = 50;

type Answer = 'done' | 'refused' | 'none';

interface Expected {
  readonly own: number;
  readonly declared: number;
  readonly answers: readonly Answer[];
}

// What Terraform declares counts at once, before anything follows the apply.
const mustBecome = (so: Expected, step: Step): Expected => {
  const { own, declared } = so;
  const answered = (answer: Answer, now: Partial<Expected> = {}): Expected => ({
    ...so,
    ...now,
    answers: [...so.answers, answer],
  });
  const isFull = own + declared >= MOST;

  switch (step) {
    case 'one is cancelled':
      return own > 0 ? answered('done', { own: own - 1 }) : answered('none');
    case 'one is planned':
      return isFull ? answered('refused') : answered('done', { own: own + 1 });
    case 'a follow-up is planned and takes its turn':
      return answered(isFull ? 'refused' : 'done');
    case 'Terraform declares the same':
      return answered('done');
    case 'Terraform declares two more':
      return own + declared + 2 > MOST
        ? answered('refused')
        : answered('done', { declared: declared + 2 });
    case 'Terraform declares one fewer':
      return declared > 0
        ? answered('done', { declared: declared - 1 })
        : answered('none');
  }
};

const TERRAFORM = 'routines of Terraform';

const IN_AN_HOUR = new Date('2027-01-04T13:00:00Z');

const planned = (
  world: RoutinesOfJuno,
  schedule: { readonly cron: string } | { readonly at: Date },
  isPrivate = false,
) =>
  world.app.plan({
    agentId: JUNO.id,
    place: isPrivate
      ? { kind: 'private', chatId: 'chat_1', personId: ANN_ID.value }
      : { kind: 'main' },
    title: 'Look',
    instruction: 'Look at main.',
    schedule,
    timezone: null,
    by: { kind: 'person', userId: ANN_ID },
  });

const YEARLY = { cron: '0 4 1 1 *' };

const has = async (
  world: RoutinesOfJuno,
  kind: Kind,
  many: number,
): Promise<void> => {
  if (kind === 'routines of Terraform') {
    // An agent of before may have more than it could get now.
    world.agent = juno({ version: 2, routines: declaring(many).routines });
    await world.declared.follow(JUNO.id);

    return;
  }

  for (let made = 0; made < many; made += 1) {
    const { id } = await (kind === 'follow-ups in private'
      ? planned(world, { at: new Date('2028-01-04T13:00:00Z') }, true)
      : planned(world, YEARLY));

    if (kind === 'paused routines') {
      await world.failsThreeTimes(id);
    }
  }
};

const taken = async (world: RoutinesOfJuno, step: Step): Promise<Answer> => {
  const declared = world.agent?.routines.length ?? 0;

  if (step === 'Terraform declares the same') {
    return world.applies(declared);
  }

  if (step === 'Terraform declares two more') {
    return world.applies(declared + 2);
  }

  if (step === 'Terraform declares one fewer') {
    return declared > 0 ? world.applies(declared - 1) : 'none';
  }

  if (step === 'one is cancelled') {
    const one = (await world.app.ofAgent(JUNO.id, ANN_ID)).find(
      (each) => each.definedIn === 'app',
    );

    return one &&
      (await world.app.cancel({
        agentId: JUNO.id,
        routineId: one.id,
        viewer: ANN_ID,
        by: { kind: 'person', userId: ANN_ID },
      }))
      ? 'done'
      : 'none';
  }

  try {
    if (step === 'one is planned') {
      await planned(world, YEARLY);
    } else {
      const then = world.now;

      await planned(world, { at: IN_AN_HOUR });
      world.now = IN_AN_HOUR;
      await world.server().processDue();
      world.now = then;
    }

    return 'done';
  } catch (error) {
    if (error instanceof TooManyRoutinesError) {
      return 'refused';
    }

    throw error;
  }
};

const FIRST = 25;

oracleProperty({
  id: 'agent-routine-room',
  law: {
    statement:
      'An agent can have 50 routines and follow-ups: those of its team, of private chats and of Terraform count, also while they are paused. One that is cancelled, or a follow-up that took its turn, makes room. When there is no room, nothing is planned. An apply that declares more routines than before, and more than there is room for, fails and changes nothing. An agent that has too many already keeps them, and Terraform can declare as many as before or fewer.',
    authority:
      'TooManyRoutinesError: ‘An agent can have 50 routines and follow-ups. Cancel one first.’ RoutinePlans: ‘How many routines and follow-ups an agent has: those planned in the app, and those that Terraform declares.’ RoutineRepository.ofAgent: ‘without those that are finished’. RoutinePlans.assertMayDeclare: ‘An agent that has too many already keeps them, but Terraform cannot declare more than it did before.’',
    limits:
      'Terraform counts by number: it may replace one routine by another when there are too many. An agent that is new with Terraform is a unit test. A follow-up that gets its turn back while others took its room is let in too. That several planned at once stay within 50 is a test on the database.',
  },
  owns: [
    'src/contexts/agents/application/services/agent-routines.service.ts#AgentRoutines.plan',
    'src/contexts/agents/application/commands/handlers/adopt-agent.handler.ts#AdoptAgentHandler.execute',
    'src/contexts/agents/domain/value-objects/routine-plans.vo.ts#RoutinePlans.assertRoomForOne',
    'src/contexts/agents/domain/value-objects/routine-plans.vo.ts#RoutinePlans.assertMayDeclare',
  ],
  histories: KINDS.flatMap((first) =>
    KINDS.filter((each) => each !== first).flatMap((second) =>
      // Only with Terraform could an agent get more than 50.
      ([first, second].includes(TERRAFORM)
        ? [48, 49, 50, 53]
        : [48, 49, 50]
      ).flatMap((many) =>
        sequences(STEPS, [first, second].includes(TERRAFORM) ? 3 : 2).map(
          (steps): History => ({
            of: [first, second],
            many,
            steps,
          }),
        ),
      ),
    ),
  ),
  label: ({ of: [first, second], many, steps }) =>
    `${FIRST} ${first} and ${many - FIRST} ${second}: ${steps.join(', ') || 'nothing more'}`,
  resolve: (history: History) => history,
  model: ({ of: [first, second], many, steps }) => {
    const declared =
      first === 'routines of Terraform'
        ? FIRST
        : second === 'routines of Terraform'
          ? many - FIRST
          : 0;
    const {
      own,
      declared: still,
      answers,
    } = steps.reduce(mustBecome, {
      own: many - declared,
      declared,
      answers: [],
    });

    return { left: own + still, answers };
  },
  driver: noting(async ({ of: [first, second], many, steps }, observe) => {
    const world = new RoutinesOfJuno('2027-01-04T12:00:00Z');
    const answers: Answer[] = [];

    const had = [
      { kind: first, times: FIRST },
      { kind: second, times: many - FIRST },
    ];

    // Terraform comes last, as the app has room for no more than 50.
    for (const { kind, times } of [
      ...had.filter((each) => each.kind !== TERRAFORM),
      ...had.filter((each) => each.kind === TERRAFORM),
    ]) {
      await has(world, kind, times);
    }

    for (const step of steps) {
      answers.push(await taken(world, step));
    }

    await world.declared.follow(JUNO.id);
    observe('routines', {
      left: (await world.app.ofAgent(JUNO.id, ANN_ID)).length,
      answers,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'routines',
      'there is room for 50',
      seen(observations, 'routines'),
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
      name: 'one is gone',
      law: 'there is room for 50',
      history: { enumerated: 0 },
      corrupt: saying('routines', { left: 47, answers: [] }),
    },
  ],
});
