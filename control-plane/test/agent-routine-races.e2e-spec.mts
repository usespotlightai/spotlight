// Two servers read a routine of Juno that is due, and both write it. Which of the two counts?
//
//   both take its turn, at once or one after the other    // → one turn, and one event
//   Ann cancels it while a server takes its turn    // → whichever came first, and the other is refused
//   three servers follow the first apply of Terraform at once    // → each routine is there once
//   two routines are due, and a server asks for one    // → the one that waits longest
import { randomUUID } from 'node:crypto';

import { DeclaredRoutines } from '@agents/application/services/declared-routines.service';
import { Agent } from '@agents/domain/aggregates/agent.aggregate';
import { Routine } from '@agents/domain/aggregates/routine.aggregate';
import { RoutineVersionConflictError } from '@agents/domain/exceptions/routine-version-conflict.error';
import type { RoutineRepository } from '@agents/domain/repositories/routine.repository';
import { AgentKey } from '@agents/domain/value-objects/agent-key.vo';
import { AgentName } from '@agents/domain/value-objects/agent-name.vo';
import { AgentPrompt } from '@agents/domain/value-objects/agent-prompt.vo';
import { AgentRole } from '@agents/domain/value-objects/agent-role.vo';
import { AgentRoster } from '@agents/domain/value-objects/agent-roster.vo';
import { EndedTurn } from '@agents/domain/value-objects/ended-turn.vo';
import { MonthlyCeiling } from '@agents/domain/value-objects/monthly-ceiling.vo';
import { RoutineAuthor } from '@agents/domain/value-objects/routine-author.vo';
import { RoutineDefinition } from '@agents/domain/value-objects/routine-definition.vo';
import { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import { RoutineSchedule } from '@agents/domain/value-objects/routine-schedule.vo';
import { RoutineTask } from '@agents/domain/value-objects/routine-task.vo';
import { RoutineTrigger } from '@agents/domain/value-objects/routine-trigger.vo';
import { TaskPolicy } from '@agents/domain/value-objects/task-policy.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import { CronRoutineCalendar } from '@agents/infrastructure/calendar/cron-routine-calendar';
import { DrizzleAgents } from '@agents/infrastructure/persistence/drizzle/repositories/agent.repository';
import { DrizzleRoutines } from '@agents/infrastructure/persistence/drizzle/repositories/routine.repository';
import { routine } from '@agents/infrastructure/persistence/drizzle/schemas/routine.schema';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { afterAll, beforeAll } from 'vitest';

import { noting, saying, seen, sequences } from './seams/histories';
import { openDatabase, type TestDatabase } from './support/database';

const NOON = new Date('2027-01-04T12:00:00.000Z');
const ONE = new Date('2027-01-04T13:00:00.000Z');
const CALENDAR = new CronRoutineCalendar();
const ANN = RoutineAuthor.of({ kind: 'person', id: 'ann' });

let database: TestDatabase;
let context: DrizzleContext;
let routines: RoutineRepository;
const told: { readonly kind: string; readonly id: string }[] = [];

beforeAll(async () => {
  database = await openDatabase('agent_routine_races');
  context = new DrizzleContext(database.db);
  routines = new DrizzleRoutines(context, {
    dispatch: async (events) =>
      context.afterCommit(() => {
        for (const event of events) {
          told.push({
            kind: event.kind,
            id:
              'routineId' in event && event.routineId instanceof RoutineId
                ? event.routineId.value
                : 'of no routine',
          });
        }
      }),
  });
}, 60_000);

afterAll(async () => {
  await database.close();
});

const agentOf = (id: string) => ({
  id: AgentId.of(id),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of(`team of ${id}`),
});

const hourly = (agent: string, at = NOON, cron = '0 * * * *'): Routine =>
  Routine.plan({
    id: RoutineId.of(randomUUID()),
    agent: agentOf(agent),
    by: ANN,
    task: RoutineTask.of({ title: 'Look', instruction: 'Look at main.' }),
    schedule: RoutineSchedule.repeating(cron, 'UTC', CALENDAR),
    place: WakeUpPlace.main,
    at,
    calendar: CALENDAR,
  });

const definitionOf = (
  key: string,
  event = 'github.checks.failed',
): RoutineDefinition =>
  RoutineDefinition.of({
    key,
    trigger: RoutineTrigger.event({ event }),
    instruction: 'Look.',
  });

const declared = (
  agent: string,
  definition: RoutineDefinition,
  at: Date,
): Routine =>
  Routine.declare({
    id: RoutineId.of(randomUUID()),
    agent: agentOf(agent),
    definition,
    version: 2,
    at,
    calendar: CALENDAR,
  });

const again = async (id: RoutineId): Promise<Routine> => {
  const found = await routines.withId(id);

  if (!found) {
    throw new Error(`routine ${id.value} is gone`);
  }

  return found;
};

// ---- Two writes of one routine ----

const WRITES = {
  'a server takes its turn': (routine: Routine) =>
    routine.takeTurn(true, ONE, CALENDAR),
  'another server takes its turn': (routine: Routine) =>
    routine.takeTurn(true, ONE, CALENDAR),
  'a stopped agent skips its turn': (routine: Routine) =>
    routine.takeTurn(false, ONE, CALENDAR),
  'Ann calls it otherwise': (routine: Routine) =>
    routine.change(
      { task: RoutineTask.of({ title: 'Mine', instruction: 'Look.' }) },
      ONE,
      CALENDAR,
    ),
  'Ann cancels it': (routine: Routine) => routine.cancel(ANN, ONE),
  'its last turn failed': (routine: Routine) =>
    routine.countTurns([EndedTurn.of(WakeUpId.of('wake_1'), 'failed')], ONE),
} as const satisfies Record<string, (routine: Routine) => Routine>;

type Write = keyof typeof WRITES;

// What each leaves behind, and tells.
const LEAVES: Readonly<
  Record<Write, { readonly row: string; readonly tells: readonly string[] }>
> = {
  'a server takes its turn': {
    row: 'Look, 1 turns, 0 failures, due 14:00',
    tells: ['routine.came-due'],
  },
  'another server takes its turn': {
    row: 'Look, 1 turns, 0 failures, due 14:00',
    tells: ['routine.came-due'],
  },
  'a stopped agent skips its turn': {
    row: 'Look, 0 turns, 0 failures, due 14:00',
    tells: [],
  },
  'Ann calls it otherwise': {
    row: 'Mine, 0 turns, 0 failures, due 14:00',
    tells: ['routine.changed'],
  },
  'Ann cancels it': { row: 'gone', tells: ['routine.cancelled'] },
  'its last turn failed': {
    row: 'Look, 0 turns, 1 failures, due 13:00',
    tells: [],
  },
};

// oxlint-disable-next-line typescript/no-unsafe-type-assertion
const EVERY_WRITE = Object.keys(WRITES) as readonly Write[];

interface Race {
  readonly first: Write;
  readonly second: Write;
  readonly atOnce: boolean;
}

const rowOf = (routine: Routine | null): string =>
  routine
    ? `${routine.task.title}, ${routine.turns} turns, ${routine.failures} failures, due ${routine.nextDueAt?.toISOString().slice(11, 16)}`
    : 'gone';

const answerOf = async (saved: Promise<void>): Promise<string> => {
  try {
    await saved;

    return 'saved';
  } catch (error) {
    if (error instanceof RoutineVersionConflictError) {
      return 'refused';
    }

    throw error;
  }
};

oracleProperty({
  id: 'agent-routine-races',
  law: {
    statement:
      'Of two writes from the same reading of a routine, one counts and the other is refused as a conflict. The routine is as the one left it, and only its events are told.',
    authority:
      'RoutineTurns.take: ‘Another replica took the turn, or somebody changed the routine.’ RoutineVersionConflictError: ‘has changed. Reload and try again.’',
    limits:
      'Two writes. At once, Postgres decides which comes first, so the trace says only that it is one of them.',
  },
  owns: [
    'src/contexts/agents/infrastructure/persistence/drizzle/repositories/routine.repository.ts#DrizzleRoutines.save',
  ],
  histories: EVERY_WRITE.flatMap((first) =>
    EVERY_WRITE.flatMap((second) =>
      [false, true].map((atOnce): Race => ({ first, second, atOnce })),
    ),
  ),
  label: ({ first, second, atOnce }) =>
    `${first}, ${atOnce ? 'and at once' : 'and then'} ${second}`,
  resolve: (race: Race) => race,
  model: ({ first, atOnce }) => ({
    answers: atOnce ? ['refused', 'saved'] : ['saved', 'refused'],
    row: atOnce ? 'as one of them left it' : LEAVES[first].row,
    told: atOnce ? 'what that one tells' : LEAVES[first].tells,
  }),
  driver: noting(async ({ first, second, atOnce }, observe) => {
    const planned = hourly('juno');

    await routines.save(planned);

    const writes = [
      WRITES[first](await again(planned.id)),
      WRITES[second](await again(planned.id)),
    ];
    const before = told.length;
    const answers: string[] = [];

    if (atOnce) {
      answers.push(
        ...(await Promise.all(
          writes.map((each) => answerOf(routines.save(each))),
        )),
      );
    } else {
      for (const each of writes) {
        answers.push(await answerOf(routines.save(each)));
      }
    }

    const row = rowOf(await routines.withId(planned.id));
    const tells = told
      .slice(before)
      .filter(({ id }) => id === planned.id.value)
      .map(({ kind }) => kind);
    const won = LEAVES[answers[0] === 'saved' ? first : second];

    observe('answers', atOnce ? answers.sort() : answers);
    observe('row', atOnce && row === won.row ? 'as one of them left it' : row);
    observe(
      'told',
      atOnce && tells.join() === won.tells.join()
        ? 'what that one tells'
        : tells,
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'answers',
      'one write counts',
      seen(observations, 'answers'),
      expected.answers,
    ) ??
    differs(
      'row',
      'the routine is as that one left it',
      seen(observations, 'row'),
      expected.row,
    ) ??
    differs(
      'told',
      'only its events are told',
      seen(observations, 'told'),
      expected.told,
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
      name: 'both count',
      law: 'one write counts',
      history: { enumerated: 0 },
      corrupt: saying('answers', ['saved', 'saved']),
    },
    {
      name: 'it is gone',
      law: 'the routine is as that one left it',
      history: { enumerated: 0 },
      corrupt: saying('row', 'gone'),
    },
    {
      name: 'both are told',
      law: 'only its events are told',
      history: { enumerated: 0 },
      corrupt: saying('told', ['routine.came-due', 'routine.came-due']),
    },
  ],
});

// ---- The first apply, on two servers at once ----

const WRITTEN = ['red-main', 'green-main', 'nightly'] as const;

oracleProperty({
  id: 'agent-routine-first-applies',
  law: {
    statement:
      'When several servers follow the first apply of an agent at once, each routine that it declares is there once, and is told once. None of the servers fails.',
    authority:
      'DeclaredRoutines: ‘The agent stays as it is until the routine is stored, so that no older declaration takes the place of a newer one.’ The unique index routine_agent_key_idx.',
    limits: 'Up to three servers and three routines, all of one version.',
  },
  owns: [
    'src/contexts/agents/application/services/declared-routines.service.ts#DeclaredRoutines.follow',
  ],
  histories: [1, 2, 3].flatMap((servers) =>
    [1, 2, 3].flatMap((declares) =>
      [1, 2, 3].map((time) => ({ servers, declares, time })),
    ),
  ),
  label: ({ servers, declares, time }) =>
    `${servers} servers, ${declares} routines, time ${time}`,
  resolve: (history: {
    readonly servers: number;
    readonly declares: number;
    readonly time: number;
  }) => history,
  model: ({ declares }) => {
    const keys = WRITTEN.slice(0, declares).sort();

    return { stored: keys, told: keys.map(() => 'routine.changed') };
  },
  driver: noting(async ({ servers, declares }, observe) => {
    const id = randomUUID();
    const agents = new DrizzleAgents(context, { dispatch: async () => {} });

    await agents.save(
      Agent.declare({
        ...agentOf(id),
        at: NOON,
        by: ChangeActor.spotlight(agentOf(id).workspaceId),
        definition: {
          key: AgentKey.of('juno'),
          name: AgentName.of(`Juno${id.slice(0, 8)}`),
          role: AgentRole.of(''),
          look: null,
          prompt: AgentPrompt.none,
          harness: null,
          model: null,
          effort: null,
          repositories: null,
          tools: [],
          tasks: TaskPolicy.withDefaults({}),
          monthlyCeiling: MonthlyCeiling.of(20),
          routines: WRITTEN.slice(0, declares).map((key) => definitionOf(key)),
        },
        harnesses: [],
        roster: AgentRoster.of([]),
      }),
    );

    const before = told.length;

    await Promise.all(
      Array.from({ length: servers }, () =>
        new DeclaredRoutines(
          agents,
          routines,
          CALENDAR,
          { generate: () => randomUUID() },
          context,
          { now: () => NOON, sleep: async () => {} },
        ).follow(AgentId.of(id)),
      ),
    );

    const stored = await routines.allOf(AgentId.of(id));

    observe('after', {
      stored: stored.map(({ key }) => key ?? 'none').sort(),
      told: told
        .slice(before)
        .filter((each) => stored.some((one) => one.id.value === each.id))
        .map(({ kind }) => kind),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'after',
      'each is there once',
      seen(observations, 'after'),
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
      name: 'it is there twice',
      law: 'each is there once',
      history: { enumerated: 0 },
      corrupt: saying('after', {
        stored: ['red-main', 'red-main'],
        told: ['routine.changed', 'routine.changed'],
      }),
    },
  ],
});

// ---- What the stored routines answer to ----

const STORED = {
  'one that is due': { due: true, waits: false, open: true },
  'one that is due later': { due: false, waits: false, open: true },
  'a paused one': { due: false, waits: false, open: true },
  'a follow-up that is over': { due: false, waits: false, open: false },
  'one of Terraform, for an event': { due: false, waits: true, open: true },
  'one for another event': { due: false, waits: false, open: true },
  'a paused one, for an event': { due: false, waits: false, open: true },
  'a due one of Ada': { due: true, waits: false, open: false },
  'one of Ada, for an event': { due: false, waits: false, open: false },
  // The same key again, from another server.
  'the one of Terraform again': { due: false, waits: true, open: true },
} as const;

type Stored = keyof typeof STORED;

const OF_ADA: readonly Stored[] = [
  'a due one of Ada',
  'one of Ada, for an event',
];

const failing = (routine: Routine): Routine =>
  routine.countTurns(
    ['1', '2', '3'].map((wake) => EndedTurn.of(WakeUpId.of(wake), 'failed')),
    NOON,
  );

// When each was planned, and when it is due. Whichever was stored first, planned first or is due first is another one.
interface Times {
  readonly at: Date;
  readonly cron: string;
}

const TIMES = {
  'the later one is due first': [
    { at: new Date('2027-01-04T11:00:00.000Z'), cron: '0 13 * * *' },
    { at: NOON, cron: '30 12 * * *' },
  ],
  'the later one was planned first': [
    { at: NOON, cron: '30 12 * * *' },
    { at: new Date('2027-01-04T11:00:00.000Z'), cron: '0 13 * * *' },
  ],
} as const satisfies Record<string, readonly [Times, Times]>;

type Order = keyof typeof TIMES;

interface Reading {
  readonly kinds: readonly Stored[];
  readonly order: Order;
}

const madeOf = (
  kind: Stored,
  { at, cron }: Times,
  own: string,
  ada: string,
): Routine => {
  switch (kind) {
    case 'one that is due':
      return hourly(own, at, cron);
    case 'one that is due later':
      return hourly(own, at, cron).takeTurn(false, ONE, CALENDAR);
    case 'a paused one':
      return failing(hourly(own, at, cron));
    case 'a follow-up that is over':
      return Routine.plan({
        id: RoutineId.of(randomUUID()),
        agent: agentOf(own),
        by: ANN,
        task: RoutineTask.of({ title: 'Look', instruction: 'Look.' }),
        schedule: RoutineSchedule.once(ONE, null, CALENDAR, at),
        place: WakeUpPlace.main,
        at,
        calendar: CALENDAR,
      }).takeTurn(true, ONE, CALENDAR);
    case 'one of Terraform, for an event':
    case 'the one of Terraform again':
      return declared(own, definitionOf('red-main'), at);
    case 'one for another event':
      return declared(
        own,
        definitionOf('green-main', 'github.checks.passed'),
        at,
      );
    case 'a paused one, for an event':
      return failing(declared(own, definitionOf('red-main'), at));
    case 'a due one of Ada':
      return hourly(ada, at, cron);
    case 'one of Ada, for an event':
      return declared(ada, definitionOf('red-main'), at);
  }
};

// Which key of whom it takes. Each is stored once.
const keyOf = (kind: Stored): string | null => {
  switch (kind) {
    case 'one of Terraform, for an event':
    case 'the one of Terraform again':
    case 'a paused one, for an event':
      return 'red-main of Juno';
    case 'one for another event':
      return 'green-main of Juno';
    case 'one of Ada, for an event':
      return 'red-main of Ada';
    case 'one that is due':
    case 'one that is due later':
    case 'a paused one':
    case 'a follow-up that is over':
    case 'a due one of Ada':
      return null;
  }
};

const EVERY_ORDER = [
  'the later one is due first',
  'the later one was planned first',
] as const;

// oxlint-disable-next-line typescript/no-unsafe-type-assertion
const EVERY_KIND = Object.keys(STORED) as readonly Stored[];

oracleProperty({
  id: 'agent-routine-readings',
  law: {
    statement:
      'A server finds the routines whose time has come, of every agent, those that wait longest first and no more than it asked for, and none that is paused, over or due later. An event finds the active routines of the teams it reaches. An agent lists its own that are not over, oldest first. A routine that Terraform declares is stored once for its agent and key, and the second is refused as a conflict.',
    authority:
      'The comments of RoutineRepository: ‘Oldest first, without those that are finished’, ‘Also those that are finished’, ‘The ones that wait for this event and are active’. The unique index routine_agent_key_idx.',
    limits:
      'Up to two routines, of two agents on two teams, and at most one asked for of two that are due. That those that wait longest come first is the code’s own.',
  },
  owns: [
    'src/contexts/agents/infrastructure/persistence/drizzle/repositories/routine.repository.ts#DrizzleRoutines.dueAt',
    'src/contexts/agents/infrastructure/persistence/drizzle/repositories/routine.repository.ts#DrizzleRoutines.waitingFor',
    'src/contexts/agents/infrastructure/persistence/drizzle/repositories/routine.repository.ts#DrizzleRoutines.ofAgent',
    'src/contexts/agents/infrastructure/persistence/drizzle/repositories/routine.repository.ts#DrizzleRoutines.allOf',
  ],
  histories: sequences(EVERY_KIND, 2).flatMap((kinds) =>
    EVERY_ORDER.map((order): Reading => ({ kinds, order })),
  ),
  label: ({ kinds, order }) => `${kinds.join(', ') || 'none'}: ${order}`,
  resolve: (reading: Reading) => reading,
  model: ({ kinds, order }) => {
    // Only the first of a key is stored, for each agent.
    const refuses = kinds.some(
      (kind, at) =>
        at > 0 &&
        keyOf(kind) !== null &&
        keyOf(kind) === keyOf(kinds[0] ?? kind),
    );
    const stored = refuses ? kinds.slice(0, 1) : kinds;
    const places = (is: (kind: Stored) => boolean): number[] =>
      stored.flatMap((kind, at) => (is(kind) ? [at] : []));
    const second = order === 'the later one is due first';
    const byDue = (found: number[]) => (second ? [...found].reverse() : found);
    const byAge = (found: number[]) => (second ? found : [...found].reverse());
    const due = byDue(places((kind) => STORED[kind].due));

    return {
      refused: kinds.length - stored.length,
      due,
      dueAtMostOne: due.slice(0, 1),
      waiting: byAge(places((kind) => STORED[kind].waits)),
      listed: byAge(places((kind) => STORED[kind].open)),
      all: byAge(places((kind) => !OF_ADA.includes(kind))),
    };
  },
  driver: noting(async ({ kinds, order }, observe) => {
    // What the cases before left is due too.
    await database.db.delete(routine);

    const own = randomUUID();
    const ada = randomUUID();
    const made = kinds.map((kind, at) =>
      madeOf(kind, TIMES[order][at === 0 ? 0 : 1], own, ada),
    );
    let refused = 0;

    for (const each of made) {
      refused += (await answerOf(routines.save(each))) === 'refused' ? 1 : 0;
    }

    const placesOf = (found: readonly Routine[]): readonly number[] =>
      found.map(({ id }) => made.findIndex((each) => each.id.equals(id)));

    observe('found', {
      refused,
      due: placesOf(await routines.dueAt(ONE, 10)),
      dueAtMostOne: placesOf(await routines.dueAt(ONE, 1)),
      waiting: placesOf(
        await routines.waitingFor('github.checks.failed', [
          agentOf(own).teamId,
        ]),
      ),
      listed: placesOf(await routines.ofAgent(AgentId.of(own))),
      all: placesOf(await routines.allOf(AgentId.of(own))),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'found',
      'each reading finds what it asks for',
      seen(observations, 'found'),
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
      name: 'one is due that nobody stored',
      law: 'each reading finds what it asks for',
      history: { enumerated: 0 },
      corrupt: saying('found', {
        refused: 0,
        due: [0],
        dueAtMostOne: [0],
        waiting: [],
        listed: [],
        all: [],
      }),
    },
  ],
});
