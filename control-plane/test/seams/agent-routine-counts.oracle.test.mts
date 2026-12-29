// Juno has a routine for each full hour, and its turns end in one way or another. When does it stop, and when does she
// ask whether to go on?
//
//   it fails, it fails, it fails    // → it pauses
//   it fails, it fails, the first of them is told again    // → it goes on
//   it fails unheard, it speaks, it fails, it fails, the first is told    // → it goes on
//   ten turns with nothing to say    // → she asks once, when she planned it herself
import { WakeUpCancelled } from '@agents/domain/events/wake-up-cancelled.event';
import { WakeUpLapsed } from '@agents/domain/events/wake-up-lapsed.event';
import { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import { WakeUpPlace } from '@agents/domain/value-objects/wake-up-place.vo';
import { JUNO } from '@agents/domain/woken-agent.fake-spec';
import { itemAt } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { ANN_ID, RoutinesOfJuno } from './agent-routines';
import { noting, saying, seen, sequences } from './histories';

const ENDS = [
  'quiet',
  'spoke',
  'failed',
  'no run',
  'lost run',
  // The team chat had to begin anew.
  'lost chat',
] as const;

type End = (typeof ENDS)[number];

const UNHEARD = {
  'fails, and the news is late': 'failed',
  'speaks, and the news is late': 'spoke',
} as const satisfies Record<string, End>;

const STEPS = [
  ...ENDS,
  'fails, and the news is late',
  'speaks, and the news is late',
  // For the first time, or again.
  'the last turn is told',
  'the first turn is told',
  'Ann resumes it',
  'Ann changes it',
] as const;

type Step = (typeof STEPS)[number];

const BEFORE = {
  'a new routine': [],
  'two failures': ['failed', 'failed'],
  'a paused one': ['failed', 'failed', 'failed'],
  'one that failed twice while it was paused, and was resumed': [
    'failed',
    'failed',
    'failed',
    'failed',
    'failed',
    'Ann resumes it',
  ],
  'eight quiet turns': Array.from({ length: 8 }, () => 'quiet' as const),
} as const satisfies Record<string, readonly Step[]>;

interface History {
  readonly by: 'Juno' | 'Ann';
  readonly before: keyof typeof BEFORE;
  readonly steps: readonly Step[];
}

// ---- What must happen ----

interface Expected {
  readonly failures: number;
  readonly quiet: number;
  readonly paused: boolean;
  readonly toldPaused: number;
  readonly asked: number;
  // How the turns ended that nobody heard of yet, oldest first.
  readonly unheard: readonly End[];
}

const BEGUN: Expected = {
  failures: 0,
  quiet: 0,
  paused: false,
  toldPaused: 0,
  asked: 0,
  unheard: [],
};

// A paused routine counts nothing.
const counted = (so: Expected, by: History['by'], end: End): Expected => {
  if (so.paused) {
    return so;
  }

  const failed = end !== 'quiet' && end !== 'spoke';
  const failures = failed ? so.failures + 1 : 0;
  const quiet = end === 'quiet' ? so.quiet + 1 : 0;
  const pauses = failures === 3;

  return {
    ...so,
    failures,
    quiet,
    paused: pauses,
    toldPaused: so.toldPaused + (pauses ? 1 : 0),
    asked: so.asked + (by === 'Juno' && quiet === 10 ? 1 : 0),
  };
};

const heard = (so: Expected, by: History['by']): Expected =>
  so.unheard.reduce<Expected>((now, end) => counted(now, by, end), {
    ...so,
    unheard: [],
  });

const mustBecome = (so: Expected, by: History['by'], step: Step): Expected => {
  switch (step) {
    case 'fails, and the news is late':
    case 'speaks, and the news is late':
      return { ...so, unheard: [...so.unheard, UNHEARD[step]] };
    case 'the last turn is told':
    case 'the first turn is told':
      return heard(so, by);
    case 'Ann resumes it':
      return so.paused ? { ...so, failures: 0, quiet: 0, paused: false } : so;
    case 'Ann changes it':
      return { ...so, failures: 0, quiet: 0, paused: false };
    case 'quiet':
    case 'spoke':
    case 'failed':
    case 'no run':
    case 'lost run':
    case 'lost chat':
      return heard({ ...so, unheard: [...so.unheard, step] }, by);
  }
};

// ---- What happens ----

// What the wake-up of each is stored as.
const STORED = {
  quiet: 'quiet',
  spoke: 'spoke',
  failed: 'failed',
  'no run': 'lapsed',
  'lost run': 'lapsed',
  'lost chat': 'cancelled',
} as const satisfies Record<End, string>;

const happens = async ({ by, before, steps }: History) => {
  const world = new RoutinesOfJuno('2027-01-04T12:00:00Z');
  const server = world.server();
  const { id } = await world.app.plan({
    agentId: JUNO.id,
    place: { kind: 'main' },
    title: 'Look',
    instruction: 'Look at main.',
    schedule: { cron: '0 * * * *' },
    timezone: null,
    by:
      by === 'Juno'
        ? { kind: 'agent', runId: RunId.of('run_1') }
        : { kind: 'person', userId: ANN_ID },
  });
  const itself = { agentId: JUNO.id, routineId: id, viewer: ANN_ID };
  const turns: End[] = [];

  const goes = (end: End): void => {
    turns.push(end);
    world.ends(id, `${turns.length}`, STORED[end]);
  };

  const tell = async (turn: number): Promise<void> => {
    const end = itemAt(turns, turn - 1);

    if (!end) {
      return;
    }

    const wakeUp = WakeUpId.of(`wake_${id}_${turn}`);
    const causes = [
      // Something else woke her with it, which concerns no routine.
      WakeUpCause.of({
        kind: 'task-ended',
        key: `task_${turn}`,
        subject: 'Drain the queue',
        instruction: null,
      }),
      WakeUpCause.of({
        kind: 'routine',
        key: `routine:${id}:${turn}`,
        subject: 'Look',
        instruction: 'Look at main.',
        routine: RoutineId.of(id),
      }),
    ];

    if (end === 'no run' || end === 'lost run') {
      await server.lapse(
        new WakeUpLapsed(
          wakeUp,
          JUNO,
          WakeUpPlace.main,
          causes,
          end === 'lost run',
          world.now,
        ),
      );
    } else if (end === 'lost chat') {
      await server.loseConversation(
        new WakeUpCancelled(
          wakeUp,
          JUNO,
          WakeUpPlace.main,
          causes,
          'conversation-gone',
          world.now,
        ),
      );
    } else {
      await server.count(causes);
    }
  };

  for (const step of [...BEFORE[before], ...steps]) {
    world.after(60);

    switch (step) {
      case 'fails, and the news is late':
      case 'speaks, and the news is late':
        goes(UNHEARD[step]);
        break;
      case 'the last turn is told':
        await tell(turns.length);
        break;
      case 'the first turn is told':
        await tell(1);
        break;
      case 'Ann resumes it':
        await world.app.resume(itself);
        break;
      case 'Ann changes it':
        await world.app.change({
          ...itself,
          title: `Look after ${world.now.toISOString()}`,
          by: { kind: 'person', userId: ANN_ID },
        });
        break;
      case 'quiet':
      case 'spoke':
      case 'failed':
      case 'no run':
      case 'lost run':
      case 'lost chat':
        goes(step);
        await tell(turns.length);
    }
  }

  const row = world.routines.rows.get(id);
  const told = (kind: string): number =>
    world.routines.told.filter((each) => each.kind === kind).length;

  return {
    state: row?.state,
    rests: row?.nextDueAt === null,
    toldPaused: told('routine.paused'),
    asked: told('routine.idle'),
  };
};

oracleProperty({
  id: 'agent-routine-counts',
  law: {
    statement:
      'A routine pauses after three turns in a row that failed, and says so once. A turn without a run, or whose run or team chat got lost, failed too. After ten turns in a row with nothing to say, an agent asks once whether to go on with a routine that it planned itself, and never about one that a person planned. Each turn counts once, in the order in which the turns took place, whenever and however often its end is told: as soon as anything is told, all that ended by then counts. What ended while the routine was paused does not count, unless it is told only after a person resumed it. A person who resumes or changes the routine lets it begin anew.',
    authority:
      'Routine.countTurns: ‘It pauses after three failures, and asks after ten turns with nothing to say.’ RoutineTurns.count: ‘The news of several can come late, twice or out of order, so it counts all that ended by now and were not counted yet, in the order in which they took place.’ Routine.resume: ‘Lets it go on after it paused itself.’ The routine spec: ‘pauses after three failures in a row, and goes on when somebody resumes it’.',
    limits:
      'The wake-ups that ended come from the oracle; that the database finds those after the last one that counted is a test on the database, and that a turn waits for an older one that is still open is a unit test. One wake-up has one turn. The order comes from the clocks of the servers: where those of two differ, a turn that one asked for later can look older than the last one that counted, and is then passed over. Whether a changed routine must forget its failures is written down nowhere.',
  },
  owns: [
    'src/contexts/agents/application/services/routine-turns.service.ts#RoutineTurns.count',
    'src/contexts/agents/application/services/routine-turns.service.ts#RoutineTurns.loseConversation',
    'src/contexts/agents/domain/aggregates/routine.aggregate.ts#Routine.countTurns',
    'src/contexts/agents/domain/aggregates/routine.aggregate.ts#Routine.resume',
  ],
  histories: (['Juno', 'Ann'] as const).flatMap((by) =>
    (
      [
        'a new routine',
        'two failures',
        'a paused one',
        'one that failed twice while it was paused, and was resumed',
        'eight quiet turns',
      ] as const
    ).flatMap((before) =>
      sequences(STEPS, by === 'Juno' && before === 'two failures' ? 4 : 3).map(
        (steps): History => ({
          by,
          before,
          steps,
        }),
      ),
    ),
  ),
  label: ({ by, before, steps }) =>
    `${before} by ${by}: ${steps.join(', ') || 'nothing more'}`,
  resolve: (history: History) => history,
  model: ({ by, before, steps }) => {
    const { paused, toldPaused, asked } = [...BEFORE[before], ...steps].reduce(
      (so, step) => mustBecome(so, by, step),
      BEGUN,
    );

    return {
      state: paused ? 'paused' : 'active',
      rests: paused,
      toldPaused,
      asked,
    };
  },
  driver: noting(async (history, observe) => {
    observe('routine', await happens(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'routine',
      'it stops and asks when it must',
      seen(observations, 'routine'),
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
      name: 'it pauses without a failure',
      law: 'it stops and asks when it must',
      history: { enumerated: 0 },
      corrupt: saying('routine', {
        state: 'paused',
        rests: true,
        toldPaused: 1,
        asked: 0,
      }),
    },
  ],
});
