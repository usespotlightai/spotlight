// Juno looks at main each day at nine in Luxembourg, or once at a time. Who may change that, and when is it due then?
//
//   at eight, somebody makes it each full hour    // → due at nine, and every hour from then on
//   Ann moves it to New York    // → due at nine there
//   Ben changes what Ann planned in her private chat    // → no such routine
import { InvalidRoutineError } from '@agents/domain/exceptions/invalid-routine.error';
import { RoutineId } from '@agents/domain/value-objects/routine-id.vo';
import { WakeUpCause } from '@agents/domain/value-objects/wake-up-cause.vo';
import { WakeUpId } from '@agents/domain/value-objects/wake-up-id.vo';
import { JUNO } from '@agents/domain/woken-agent.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { nextTurnAfter } from './agent-routine-times';
import { ANN_ID, RoutinesOfJuno, toldOf } from './agent-routines';
import { noting, saying, seen, sequences } from './histories';

const PEOPLE = {
  Ann: ANN_ID,
  Ben: UserId.of('ben'),
  // Juno herself, in the chat of the team: it shows only what the team may see.
  Juno: null,
} as const;

type Who = keyof typeof PEOPLE;

// Whom the team hears of.
const BY = {
  Ann: 'person ann',
  Ben: 'person ben',
  Juno: 'agent run_1',
} as const satisfies Record<Who, string>;

interface Written {
  readonly title?: string;
  readonly instruction?: string;
  readonly schedule?: { readonly cron: string } | { readonly at: string };
  readonly timezone?: string;
}

const CHANGES = {
  'calls it otherwise': { title: 'Look twice' },
  'asks for something else': { instruction: 'Look at develop.' },
  'gives it no title': { title: ' ' },
  'makes it hourly': { schedule: { cron: '0 * * * *' } },
  'moves it to New York': { timezone: 'America/New_York' },
  'makes it daily in New York': {
    schedule: { cron: '0 9 * * *' },
    timezone: 'America/New_York',
  },
  'makes it once, tomorrow': { schedule: { at: '2027-01-06T10:00:00.000Z' } },
  'makes it once, last year': { schedule: { at: '2026-01-06T10:00:00.000Z' } },
  'makes it soon': { schedule: { cron: 'soon' } },
  'moves it to Mars': { timezone: 'Mars/Base' },
  'moves it to no zone': { timezone: ' ' },
} as const satisfies Record<string, Written>;

type Change = keyof typeof CHANGES;

const REFUSED: readonly Change[] = [
  'gives it no title',
  'makes it once, last year',
  'makes it soon',
  'moves it to Mars',
  'moves it to no zone',
];

type Step =
  | {
      readonly who: Who;
      readonly does: Change | 'cancels it' | 'resumes it';
      readonly ofAnother?: true;
    }
  | '61 minutes pass';

// oxlint-disable-next-line typescript/no-unsafe-type-assertion
const EVERY_CHANGE = Object.keys(CHANGES) as readonly Change[];

const STEPS: readonly Step[] = [
  '61 minutes pass',
  ...[...EVERY_CHANGE, 'cancels it' as const, 'resumes it' as const].map(
    (does) => ({ who: 'Ann' as const, does }),
  ),
  ...(['Ben', 'Juno'] as const).flatMap((who) =>
    (['calls it otherwise', 'cancels it', 'resumes it'] as const).map(
      (does) => ({ who, does }),
    ),
  ),
  { who: 'Ann', does: 'calls it otherwise', ofAnother: true },
  { who: 'Ann', does: 'cancels it', ofAnother: true },
];

interface History {
  readonly chat: 'of the team' | 'of Ann';
  readonly begins: 'daily' | 'paused' | 'once';
  readonly steps: readonly Step[];
}

// ---- What must happen ----

const BEGINS = Date.parse('2027-01-05T06:30:00Z');

type Answer = 'done' | 'refused' | 'no such routine';

interface Plan {
  readonly title: string;
  readonly instruction: string;
  readonly when: { readonly cron: string } | { readonly at: string };
  readonly zone: string;
  readonly paused: boolean;
  readonly due: string | null;
}

interface Expected {
  readonly now: number;
  readonly plan: Plan | null;
  readonly answers: readonly Answer[];
  readonly told: readonly string[];
}

const dueOf = (when: Plan['when'], zone: string, now: number): string | null =>
  'at' in when
    ? when.at
    : (nextTurnAfter(when.cron, zone, new Date(now))?.toISOString() ?? null);

const begun = ({ begins }: History): Expected => {
  const when =
    begins === 'once'
      ? { at: '2027-01-08T10:00:00.000Z' }
      : { cron: '0 9 * * *' };
  const paused = begins === 'paused';

  return {
    now: BEGINS,
    plan: {
      title: 'Look',
      instruction: 'Look at main.',
      when,
      zone: 'Europe/Luxembourg',
      paused,
      due: paused ? null : dueOf(when, 'Europe/Luxembourg', BEGINS),
    },
    answers: [],
    told: [],
  };
};

const mustBecome = (
  so: Expected,
  chat: History['chat'],
  step: Step,
): Expected => {
  if (step === '61 minutes pass') {
    return { ...so, now: so.now + 61 * 60_000 };
  }

  const { plan, now } = so;
  const answers = (answer: Answer, ...told: readonly string[]): Expected => ({
    ...so,
    answers: [...so.answers, answer],
    told: [...so.told, ...told],
  });
  const place = chat === 'of Ann' ? 'private:chat_1' : 'main';

  if (!plan || step.ofAnother || (chat === 'of Ann' && step.who !== 'Ann')) {
    return answers('no such routine');
  }

  if (step.does === 'cancels it') {
    return {
      ...answers(
        'done',
        `cancelled, ${plan.title}, ${place}, by ${BY[step.who]}`,
      ),
      plan: null,
    };
  }

  if (step.does === 'resumes it') {
    return {
      ...(plan.paused
        ? answers('done', `changed, ${plan.title}, ${place}`)
        : answers('done')),
      plan: plan.paused
        ? { ...plan, paused: false, due: dueOf(plan.when, plan.zone, now) }
        : plan,
    };
  }

  if (REFUSED.includes(step.does)) {
    return answers('refused');
  }

  const change: Written = CHANGES[step.does];
  const when = change.schedule ?? plan.when;
  const zone = change.timezone ?? plan.zone;

  return {
    ...answers('done', `changed, ${change.title ?? plan.title}, ${place}`),
    plan: {
      title: change.title ?? plan.title,
      instruction: change.instruction ?? plan.instruction,
      when,
      zone,
      paused: false,
      due: dueOf(when, zone, now),
    },
  };
};

// ---- What happens ----

const answerOf = async (
  act: () => Promise<object | boolean | null>,
): Promise<Answer> => {
  try {
    const done = await act();

    return done === null || done === false ? 'no such routine' : 'done';
  } catch (error) {
    if (error instanceof InvalidRoutineError) {
      return 'refused';
    }

    throw error;
  }
};

const planned = async ({ chat, begins }: History) => {
  const world = new RoutinesOfJuno(new Date(BEGINS).toISOString());
  const { id } = await world.app.plan({
    agentId: JUNO.id,
    place:
      chat === 'of Ann'
        ? { kind: 'private', chatId: 'chat_1', personId: ANN_ID.value }
        : { kind: 'main' },
    title: 'Look',
    instruction: 'Look at main.',
    schedule:
      begins === 'once'
        ? { at: new Date('2027-01-08T10:00:00.000Z') }
        : { cron: '0 9 * * *' },
    timezone: 'Europe/Luxembourg',
    by: { kind: 'person', userId: ANN_ID },
  });

  for (const time of begins === 'paused' ? ['1', '2', '3'] : []) {
    await world.server().count(
      WakeUpId.of(`wake_${time}`),
      [
        WakeUpCause.of({
          kind: 'routine',
          key: time,
          subject: 'Look',
          instruction: null,
          routine: RoutineId.of(id),
        }),
      ],
      'failed',
    );
  }

  return { world, id };
};

const happens = async (history: History) => {
  const { world, id } = await planned(history);
  const answers: Answer[] = [];
  const before = world.routines.told.length;

  for (const step of history.steps) {
    if (step === '61 minutes pass') {
      world.after(61);
      continue;
    }

    const viewer = PEOPLE[step.who];
    const it = {
      agentId: step.ofAnother ? AgentId.of('agent_2') : JUNO.id,
      routineId: id,
      viewer,
    };
    const by =
      viewer === null
        ? ({ kind: 'agent', runId: RunId.of('run_1') } as const)
        : ({ kind: 'person', userId: viewer } as const);

    if (step.does === 'cancels it') {
      answers.push(await answerOf(() => world.app.cancel({ ...it, by })));
    } else if (step.does === 'resumes it') {
      answers.push(await answerOf(() => world.app.resume(it)));
    } else {
      const { schedule, ...rest }: Written = CHANGES[step.does];

      answers.push(
        await answerOf(() =>
          world.app.change({
            ...it,
            ...rest,
            ...(schedule && {
              schedule:
                'at' in schedule ? { at: new Date(schedule.at) } : schedule,
            }),
            by,
          }),
        ),
      );
    }
  }

  const shownTo = async (who: Who) =>
    (await world.app.ofAgent(JUNO.id, PEOPLE[who])).map((each) => ({
      title: each.title,
      instruction: each.instruction,
      when:
        'at' in each.schedule
          ? { at: each.schedule.at.toISOString() }
          : each.schedule,
      zone: each.timezone,
      paused: each.state === 'paused',
      due: each.nextDueAt?.toISOString() ?? null,
    }));

  return {
    answers,
    told: toldOf(world.routines.told.slice(before)),
    Ann: await shownTo('Ann'),
    Ben: await shownTo('Ben'),
    Juno: await shownTo('Juno'),
  };
};

oracleProperty({
  id: 'agent-routine-changes',
  law: {
    statement:
      'Whoever sees the chat that a routine belongs to sees, changes, resumes and cancels it; for everybody else, and for another agent, there is no such routine. What a change leaves out stays, and the routine is due at the next time it names after the change, also when it was paused. A change with an empty title, a time that has passed, or a schedule or zone that nobody knows is refused, and changes nothing. Resuming does nothing to a routine that goes on. The team hears of each change once, and of who cancelled it.',
    authority:
      'RoutinesPort: ‘The routines of the team chat, and those of the private chats of this viewer. Without a viewer, only the former’, ‘Null when the agent has no such routine that this viewer sees’. Routine.isOpenTo: ‘Whoever reads the conversation that it belongs to sees and changes it.’ The route: ‘Change a routine; what is left out stays as it is’. That a change lets a paused routine go on is the lifecycle’s.',
    limits:
      'A turn that is due and not taken yet, for a few seconds, is lost with any change of a routine, also of its title; nobody wrote down whether it must be. Whether the person acts on the team is asked before, by the handlers. What Terraform declares is agent-routine-declarations.',
  },
  owns: [
    'src/contexts/agents/application/services/agent-routines.service.ts#AgentRoutines.ofAgent',
    'src/contexts/agents/application/services/agent-routines.service.ts#AgentRoutines.change',
    'src/contexts/agents/application/services/agent-routines.service.ts#AgentRoutines.cancel',
    'src/contexts/agents/application/services/agent-routines.service.ts#AgentRoutines.resume',
    'src/contexts/agents/domain/aggregates/routine.aggregate.ts#Routine.change',
    'src/contexts/agents/domain/aggregates/routine.aggregate.ts#Routine.isOpenTo',
    'src/contexts/agents/domain/value-objects/routine-schedule.vo.ts#RoutineSchedule.firstDueAt',
  ],
  histories: (['of the team', 'of Ann'] as const).flatMap((chat) =>
    (['daily', 'paused', 'once'] as const).flatMap((begins) =>
      sequences(
        STEPS,
        chat === 'of the team' && begins === 'daily' ? 3 : 2,
      ).map((steps): History => ({
        chat,
        begins,
        steps,
      })),
    ),
  ),
  label: ({ chat, begins, steps }) =>
    `${begins}, in the chat ${chat}: ${
      steps
        .map((step) =>
          typeof step === 'object'
            ? `${step.who} ${step.does}${step.ofAnother ? ' under another agent' : ''}`
            : step,
        )
        .join(', ') || 'nothing happens'
    }`,
  resolve: (history: History) => history,
  model: (history) => {
    const { plan, answers, told } = history.steps.reduce(
      (so, step) => mustBecome(so, history.chat, step),
      begun(history),
    );
    const all = plan ? [plan] : [];
    const others = history.chat === 'of Ann' ? [] : all;

    return { answers, told, Ann: all, Ben: others, Juno: others };
  },
  driver: noting(async (history, observe) => {
    observe('routine', await happens(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'routine',
      'it is what those who see it made of it',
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
      name: 'nobody sees it',
      law: 'it is what those who see it made of it',
      history: { enumerated: 0 },
      corrupt: saying('routine', {
        answers: [],
        told: [],
        Ann: [],
        Ben: [],
        Juno: [],
      }),
    },
  ],
});
