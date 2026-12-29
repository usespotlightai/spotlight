// How many routines and follow-ups can Juno have?
//
//   49, and somebody plans one    // → planned
//   50, also of Terraform and paused ones, and somebody plans one    // → refused
//   50, one is cancelled or takes its one turn, and somebody plans one    // → planned
import { juno } from '@agents/application/services/agents-in-memory.fake-spec';
import { TooManyRoutinesError } from '@agents/domain/exceptions/too-many-routines.error';
import { RoutineDefinition } from '@agents/domain/value-objects/routine-definition.vo';
import { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import { RoutineTrigger } from '@agents/domain/value-objects/routine-trigger.vo';
import { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import { JUNO } from '@agents/domain/woken-agent.fake-spec';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { ANN_ID, RoutinesOfJuno } from './agent-routines';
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

const mustBecome = (
  { many, own, answers }: { many: number; own: number; answers: Answer[] },
  step: Step,
): { many: number; own: number; answers: Answer[] } => {
  if (step === 'one is cancelled') {
    return own > 0
      ? { many: many - 1, own: own - 1, answers: [...answers, 'done'] }
      : { many, own, answers: [...answers, 'none'] };
  }

  if (many >= MOST) {
    return { many, own, answers: [...answers, 'refused'] };
  }

  return step === 'one is planned'
    ? { many: many + 1, own: own + 1, answers: [...answers, 'done'] }
    : { many, own, answers: [...answers, 'done'] };
};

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
    world.agent = juno({
      version: 2,
      routines: Array.from({ length: many }, (_, at) =>
        RoutineDefinition.of({
          key: `red-${at}`,
          trigger: RoutineTrigger.event({ event: 'github.checks.failed' }),
          instruction: 'Look.',
        }),
      ),
    });
    await world.declared.follow(JUNO.id);

    return;
  }

  for (let made = 0; made < many; made += 1) {
    const { id } = await (kind === 'follow-ups in private'
      ? planned(world, { at: new Date('2028-01-04T13:00:00Z') }, true)
      : planned(world, YEARLY));

    for (const time of kind === 'paused routines' ? ['1', '2', '3'] : []) {
      await world.server().count(
        WakeUpId.of(`${id}_${time}`),
        [
          WakeUpCause.of({
            kind: 'routine',
            key: `${id}_${time}`,
            subject: 'Look',
            instruction: null,
            routine: RoutineId.of(id),
          }),
        ],
        'failed',
      );
    }
  }
};

const taken = async (world: RoutinesOfJuno, step: Step): Promise<Answer> => {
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
      'An agent can have 50 routines and follow-ups: those of its team, of private chats and of Terraform count, also while they are paused. One that is cancelled, or a follow-up that took its turn, makes room. When there is no room, nothing is planned.',
    authority:
      'TooManyRoutinesError: ‘An agent can have 50 routines and follow-ups. Cancel one first.’ RoutinePlans: ‘How many routines and follow-ups an agent has when it gets another one.’ RoutineRepository.ofAgent: ‘without those that are finished’.',
    limits:
      'Terraform may declare more than 50, as nothing refuses that. A follow-up that gets its turn back while others took its room is let in too. That several planned at once stay within 50 is a test on the database.',
  },
  owns: [
    'src/contexts/agents/application/services/agent-routines.service.ts#AgentRoutines.plan',
    'src/contexts/agents/domain/value-objects/routine-plans.vo.ts#RoutinePlans.assertRoomForOne',
  ],
  histories: KINDS.flatMap((first) =>
    KINDS.filter((each) => each !== first).flatMap((second) =>
      [48, 49, 50].flatMap((many) =>
        sequences(STEPS, 3).map((steps): History => ({
          of: [first, second],
          many,
          steps,
        })),
      ),
    ),
  ),
  label: ({ of: [first, second], many, steps }) =>
    `${FIRST} ${first} and ${many - FIRST} ${second}: ${steps.join(', ') || 'nothing more'}`,
  resolve: (history: History) => history,
  model: ({ of: [first, second], many, steps }) => {
    let own = many;

    if (first === 'routines of Terraform') {
      own -= FIRST;
    }

    if (second === 'routines of Terraform') {
      own -= many - FIRST;
    }

    const { many: left, answers } = steps.reduce(mustBecome, {
      many,
      own,
      answers: [],
    });

    return { left, answers };
  },
  driver: noting(async ({ of: [first, second], many, steps }, observe) => {
    const world = new RoutinesOfJuno('2027-01-04T12:00:00Z');
    const answers: Answer[] = [];

    await has(world, first, FIRST);
    await has(world, second, many - FIRST);

    for (const step of steps) {
      answers.push(await taken(world, step));
    }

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
