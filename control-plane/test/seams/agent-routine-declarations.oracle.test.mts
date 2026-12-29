// Terraform declares a routine on Juno, red-main, and Ann planned one beside it in the app. What does each apply do?
//
//   an apply says something else, the news arrives    // → the same routine does the new thing
//   an apply leaves it out, the news arrives    // → it is cancelled, and Ann's stays
//   it paused itself, an apply says the same, the news arrives    // → it stays paused
//   Ann changes or cancels it    // → refused: managed in Terraform
import { juno } from '@agents/application/services/agents-in-memory.fake-spec';
import { RoutineManagedInTerraformError } from '@agents/domain/exceptions/routine-managed-in-terraform.error';
import { RoutineDefinition } from '@agents/domain/value-objects/routine-definition.vo';
import { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import { RoutineTrigger } from '@agents/domain/value-objects/routine-trigger.vo';
import { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import { JUNO } from '@agents/domain/woken-agent.fake-spec';
import { CronRoutineCalendar } from '@agents/infrastructure/calendar/cron-routine-calendar';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { nextTurnAfter } from './agent-routine-times';
import { ANN_ID, RoutinesOfJuno, toldOf } from './agent-routines';
import { noting, saying, seen, upToFourSteps } from './histories';

const NIGHTLY = { cron: '0 4 * * *', timezone: 'Europe/Luxembourg' };
const HOURLY = { cron: '0 * * * *', timezone: 'UTC' };
const RED = { on: 'github.checks.failed', match: { branch: 'main' } };

interface Written {
  readonly instruction: string;
  readonly when: typeof NIGHTLY | typeof RED;
}

const APPLIES = {
  'look nightly': { instruction: 'Look.', when: NIGHTLY },
  'look hourly': { instruction: 'Look.', when: HOURLY },
  'look again nightly': { instruction: 'Look again.', when: NIGHTLY },
  'look when main is red': { instruction: 'Look.', when: RED },
  nothing: null,
} as const satisfies Record<string, Written | null>;

type Apply = keyof typeof APPLIES;

const STEPS = [
  { apply: 'look nightly' },
  { apply: 'look hourly' },
  { apply: 'look again nightly' },
  { apply: 'look when main is red' },
  { apply: 'nothing' },
  'the news arrives',
  // A server that read Juno before the last apply. It decides once it holds her as she is.
  'the news arrives at a slow server',
  'it fails three times',
  'Ann changes it',
  'Ann cancels it',
  'Ann resumes it',
  'Ann cancels her own',
  'Juno is deleted',
] as const satisfies readonly (string | { readonly apply: Apply })[];

type Step = (typeof STEPS)[number];

type Answer = 'done' | 'managed in Terraform' | 'no such routine';

interface Held {
  readonly says: Apply;
  readonly paused: boolean;
  readonly due: string | null;
  // The how manieth red-main it is. One that comes back after an end is another one.
  readonly number: number;
}

interface Expected {
  readonly hour: number;
  readonly declared: Apply;
  // What a slow server still reads: the apply before the last one.
  readonly before: Apply;
  readonly held: Held | null;
  readonly made: number;
  readonly own: boolean;
  readonly deleted: boolean;
  readonly answers: readonly Answer[];
  readonly told: readonly string[];
}

// ---- What must happen ----

const BEGINS = Date.parse('2027-01-04T12:30:00Z');
const HOUR = 60 * 60_000;

const dueOf = (says: Apply, hour: number): string | null => {
  const written = APPLIES[says];

  return written && 'cron' in written.when
    ? (nextTurnAfter(
        written.when.cron,
        written.when.timezone,
        new Date(BEGINS + hour * HOUR),
      )?.toISOString() ?? null)
    : null;
};

// One that waits for an event answers in a thread of its own.
const placeOf = ({ says }: Pick<Held, 'says'>): string =>
  says === 'look when main is red' ? 'outside' : 'main';

const followed = (so: Expected): Expected => {
  const { declared, held, hour } = so;

  if (so.deleted || held?.says === declared) {
    return so;
  }

  if (declared === 'nothing') {
    return held
      ? {
          ...so,
          held: null,
          told: [
            ...so.told,
            `cancelled, Red main, ${placeOf(held)}, by terraform`,
          ],
        }
      : so;
  }

  const made = held ? so.made : so.made + 1;
  const next = {
    says: declared,
    paused: false,
    due: dueOf(declared, hour),
    number: held?.number ?? made,
  };

  return {
    ...so,
    made,
    held: next,
    told: [...so.told, `changed, Red main, ${placeOf(next)}`],
  };
};

const answered = (so: Expected, answer: Answer): Expected => ({
  ...so,
  answers: [...so.answers, answer],
});

const acted = (so: Expected, step: Step): Expected => {
  const { held, hour } = so;

  if (typeof step === 'object') {
    return so.deleted
      ? so
      : { ...so, declared: step.apply, before: so.declared };
  }

  switch (step) {
    case 'the news arrives':
      return followed(so);
    case 'the news arrives at a slow server':
      // It knows of no routine that is new since. The news of the last apply is still to come.
      return held || so.before !== 'nothing' ? followed(so) : so;
    case 'it fails three times':
      return held
        ? {
            ...so,
            held: { ...held, paused: true, due: null },
            told: held.paused
              ? so.told
              : [...so.told, `paused, Red main, ${placeOf(held)}`],
          }
        : so;
    case 'Ann changes it':
    case 'Ann cancels it':
      return answered(so, held ? 'managed in Terraform' : 'no such routine');
    case 'Ann resumes it':
      return answered(
        held?.paused
          ? {
              ...so,
              held: { ...held, paused: false, due: dueOf(held.says, hour) },
              told: [...so.told, `changed, Red main, ${placeOf(held)}`],
            }
          : so,
        held ? 'done' : 'no such routine',
      );
    case 'Ann cancels her own':
      return answered(
        so.own
          ? {
              ...so,
              own: false,
              told: [...so.told, 'cancelled, Red main, main, by person ann'],
            }
          : so,
        so.own ? 'done' : 'no such routine',
      );
    case 'Juno is deleted':
      return { ...so, deleted: true };
  }
};

// Each step takes an hour.
const mustBecome = (so: Expected, step: Step): Expected => {
  const next = acted(so, step);

  return { ...next, hour: so.hour + 1 };
};

const BEGUN: Expected = {
  hour: 1,
  declared: 'look nightly',
  before: 'nothing',
  held: {
    says: 'look nightly',
    paused: false,
    due: dueOf('look nightly', 0),
    number: 1,
  },
  made: 1,
  own: true,
  deleted: false,
  answers: [],
  told: [],
};

// ---- What happens ----

const definitionOf = (
  key: string,
  { instruction, when }: Written,
): RoutineDefinition =>
  RoutineDefinition.of({
    key,
    trigger:
      'cron' in when
        ? RoutineTrigger.schedule(when, new CronRoutineCalendar())
        : RoutineTrigger.event({ event: when.on, match: when.match }),
    instruction,
  });

const declaring = (says: Apply, version: number) => {
  const written = APPLIES[says];

  return juno({
    version,
    routines: written ? [definitionOf('red-main', written)] : [],
  });
};

const answerOf = async (
  act: () => Promise<object | boolean | null>,
): Promise<Answer> => {
  try {
    const done = await act();

    return done === null || done === false ? 'no such routine' : 'done';
  } catch (error) {
    if (error instanceof RoutineManagedInTerraformError) {
      return 'managed in Terraform';
    }

    throw error;
  }
};

const happens = async (steps: readonly Step[]) => {
  const world = new RoutinesOfJuno(new Date(BEGINS).toISOString());
  const server = world.server();
  const by = { kind: 'person', userId: ANN_ID } as const;
  const own = await world.app.plan({
    agentId: JUNO.id,
    place: { kind: 'main' },
    // It is called as the other one, and is still another one.
    title: 'Red main',
    instruction: 'Look.',
    schedule: { cron: '0 4 * * *' },
    timezone: 'Europe/Luxembourg',
    by,
  });
  const ids: string[] = [];
  const answers: Answer[] = [];
  let version = 1;
  let before = world.agent;
  let failed = 0;

  const declaredOne = () => {
    const found = [...world.routines.rows.values()].find(
      (each) => each.isDeclared,
    );

    if (found && !ids.includes(found.id.value)) {
      ids.push(found.id.value);
    }

    return found;
  };
  const itself = () => ({
    agentId: JUNO.id,
    routineId: declaredOne()?.id.value ?? 'nothing',
    viewer: ANN_ID,
  });

  world.agent = declaring('look nightly', version);
  await world.declared.follow(JUNO.id);

  const toldBefore = world.routines.told.length;

  declaredOne();
  world.after(60);

  for (const step of steps) {
    if (typeof step === 'object') {
      if (world.agent) {
        before = world.agent;
        version += 1;
        world.agent = declaring(step.apply, version);
      }

      world.after(60);
      continue;
    }

    switch (step) {
      case 'the news arrives':
        await world.declared.follow(JUNO.id);
        break;
      case 'the news arrives at a slow server':
        world.readBefore = before;
        await world.declared.follow(JUNO.id);
        world.readBefore = undefined;
        break;
      case 'it fails three times': {
        const routine = declaredOne();

        for (let time = 0; routine && time < 3; time += 1) {
          failed += 1;
          await server.count(
            WakeUpId.of(`wake_${failed}`),
            [
              WakeUpCause.of({
                kind: 'routine',
                key: `turn_${failed}`,
                subject: 'Red main',
                instruction: null,
                routine: RoutineId.of(routine.id.value),
              }),
            ],
            'failed',
          );
        }
        break;
      }
      case 'Ann changes it':
        answers.push(
          await answerOf(() =>
            world.app.change({ ...itself(), title: 'Mine', by }),
          ),
        );
        break;
      case 'Ann cancels it':
        answers.push(
          await answerOf(() => world.app.cancel({ ...itself(), by })),
        );
        break;
      case 'Ann resumes it':
        answers.push(await answerOf(() => world.app.resume(itself())));
        break;
      case 'Ann cancels her own':
        answers.push(
          await answerOf(() =>
            world.app.cancel({ ...itself(), routineId: own.id, by }),
          ),
        );
        break;
      case 'Juno is deleted':
        world.agent = null;
        break;
    }

    declaredOne();
    world.after(60);
  }

  const listed = await world.app.ofAgent(JUNO.id, null);
  const seenOf = (from: 'terraform' | 'app') =>
    listed
      .filter((each) => each.definedIn === from)
      .map(
        ({
          title,
          instruction,
          schedule,
          timezone,
          state,
          by: author,
          place,
          nextDueAt,
          id,
        }) => ({
          title,
          instruction,
          schedule,
          timezone,
          state,
          by: author.kind,
          place: place.kind,
          due: nextDueAt?.toISOString() ?? null,
          ...(from === 'terraform' && { number: ids.indexOf(id) + 1 }),
        }),
      );

  return {
    terraform: seenOf('terraform'),
    app: seenOf('app'),
    answers,
    // The thread of an event bears the id of the routine.
    told: toldOf(world.routines.told.slice(toldBefore)).map((each) =>
      each.replace(/outside:\w+/, 'outside'),
    ),
  };
};

const shown = ({ says, paused, due, number }: Held) => {
  const written = APPLIES[says];

  if (!written) {
    return [];
  }

  const { when, instruction } = written;

  return [
    {
      title: 'Red main',
      instruction,
      schedule: 'cron' in when ? { cron: when.cron } : when,
      timezone: 'cron' in when ? when.timezone : 'UTC',
      state: paused ? 'paused' : 'active',
      by: 'terraform',
      place: 'cron' in when ? 'main' : 'outside',
      due,
      number,
    },
  ];
};

oracleProperty({
  id: 'agent-routine-declarations',
  law: {
    statement:
      'After the news of an apply, an agent has the routines that Terraform declares now, whatever an older or slower reading says. One that says something else changes in place and goes on, also when it had paused itself. One that says the same stays as it is, also paused. One that is left out is cancelled, and comes back as a new one. The app refuses to change or cancel them, but resumes one that paused itself. What people plan in the app stays out of Terraform’s reach. A deleted agent gets none. The team hears once of each that is new, changed, paused, resumed or cancelled, and by whom it was cancelled.',
    authority:
      'DeclaredRoutines: ‘Gives an agent the routines that Terraform declares on it, and takes away those it no longer declares’, ‘no older declaration takes the place of a newer one’. Routine.redeclare: ‘Takes over a newer declaration. An older one, told late, changes nothing. One that says the same only counts.’ RoutineManagedInTerraformError. The resume route: ‘Resume a routine that paused itself after three failed turns’. That an apply with other words lets a paused one go on is the lifecycle’s: redefine leads from paused to active.',
    limits:
      'One declared routine and one from the app. Steps come one after another; two servers that follow at once wait for each other in the database, which agents.locked stands for. What becomes of the routines of a deleted agent is ForgetAgents.',
  },
  owns: [
    'src/contexts/agents/application/services/declared-routines.service.ts#DeclaredRoutines.follow',
    'src/contexts/agents/domain/aggregates/routine.aggregate.ts#Routine.declare',
    'src/contexts/agents/domain/aggregates/routine.aggregate.ts#Routine.redeclare',
    'src/contexts/agents/domain/aggregates/routine.aggregate.ts#Routine.cancel',
    'src/contexts/agents/domain/value-objects/routine-schedule.vo.ts#RoutineSchedule.declared',
  ],
  histories: upToFourSteps(STEPS, { ...BEGUN, hour: 0 }, (so, step) => ({
    ...mustBecome(so, step),
    // An hour more changes nothing by itself.
    hour: 0,
  })),
  label: (steps) =>
    steps
      .map((step) =>
        typeof step === 'object' ? `an apply says: ${step.apply}` : step,
      )
      .join(', ') || 'nothing happens',
  resolve: (steps: readonly Step[]) => steps,
  model: (steps) => {
    const { held, own, answers, told } = steps.reduce(mustBecome, BEGUN);
    const nightly = shown({
      says: 'look nightly',
      paused: false,
      due: dueOf('look nightly', 0),
      number: 0,
    }).map(({ number: _, ...each }) => ({ ...each, by: 'person' }));

    return {
      terraform: held ? shown(held) : [],
      app: own ? nightly : [],
      answers,
      told,
    };
  },
  driver: noting(async (steps, observe) => {
    observe('routines', await happens(steps));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'routines',
      'Terraform has its routines, and people have theirs',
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
      name: 'there are none',
      law: 'Terraform has its routines, and people have theirs',
      history: { enumerated: 0 },
      corrupt: saying('routines', {
        terraform: [],
        app: [],
        answers: [],
        told: [],
      }),
    },
  ],
});
