// Two tasks ask Juno something in its team chat, and one of the questions is closed before Juno has a run for it. Does Juno
// still wake up for it?
//
//   question 1 comes, question 1 is closed    // → Juno sleeps on, and its $0.50 are free again
//   question 1 comes, question 1 is closed, question 1 comes    // → it wakes up for it after all
//   question 1 comes, its run begins, question 1 is closed    // → the run goes on
//   a task ends, question 1 comes, a person tags it, its run begins, its run ends, question 1 is closed
//       // → it goes on for the person alone, and its $0.50 are free again
//   question 1 comes, question 2 comes, question 1 is closed    // → goes for question 2 now
//   question 1 comes, its run begins, a task ends, question 2 comes, question 2 is closed    // → only the task waits
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { AgentWork, JUNO, MINUTE } from './agent-work-in-memory';
import { noting, saying, seen } from './histories';

const CAUSES = ['question 1', 'question 2', 'a task', 'a person'] as const;

type Cause = (typeof CAUSES)[number];

const STEPS = [
  'question 1 comes',
  'question 2 comes',
  'a task ends',
  'a person tags it',
  'question 1 is closed',
  'question 2 is closed',
  'its run begins',
  'its run ends',
] as const;

type Step = (typeof STEPS)[number];

const COMES: Partial<Record<Step, Cause>> = {
  'question 1 comes': 'question 1',
  'question 2 comes': 'question 2',
  'a task ends': 'a task',
  'a person tags it': 'a person',
};

const CLOSES: Partial<Record<Step, Cause>> = {
  'question 1 is closed': 'question 1',
  'question 2 is closed': 'question 2',
};

const KINDS = {
  'question 1': 'task-asked',
  'question 2': 'task-asked',
  'a task': 'task-ended',
  'a person': 'task-tagged',
} as const;

// ---- What the rule says ----

interface Juno {
  readonly waits: readonly Cause[];
  // It has its turn. While a person talks in the chat, its run begins later.
  readonly goes: readonly Cause[];
  readonly hasRun: boolean;
  // What it had a run for.
  readonly done: readonly Cause[];
  readonly said: readonly string[];
}

const ASLEEP: Juno = { waits: [], goes: [], hasRun: false, done: [], said: [] };

const nextGoes = (juno: Juno): Juno =>
  juno.goes.length === 0 && juno.waits.length > 0
    ? {
        ...juno,
        waits: [],
        goes: juno.waits,
        said: [...juno.said, `goes for ${juno.waits.join(' + ')}`],
      }
    : juno;

const without = (causes: readonly Cause[], closed: Cause): readonly Cause[] =>
  causes.filter((each) => each !== closed);

const sleepsOn = (juno: Juno, closed: Cause): Juno => {
  const waits = without(juno.waits, closed);
  const goes = juno.hasRun ? juno.goes : without(juno.goes, closed);
  const isOver =
    (juno.waits.length > 0 && waits.length === 0) ||
    (juno.goes.length > 0 && goes.length === 0);

  return nextGoes({
    ...juno,
    waits,
    goes,
    said: isOver ? [...juno.said, `not for ${closed}`] : juno.said,
  });
};

const after = (juno: Juno, step: Step): Juno => {
  const comes = COMES[step];
  const closes = CLOSES[step];

  if (comes) {
    return [...juno.waits, ...juno.goes, ...juno.done].includes(comes)
      ? juno
      : nextGoes({ ...juno, waits: [...juno.waits, comes] });
  }

  if (closes) {
    return sleepsOn(juno, closes);
  }

  if (step === 'its run begins') {
    return juno.goes.length > 0 ? { ...juno, hasRun: true } : juno;
  }

  return juno.hasRun
    ? nextGoes({
        ...juno,
        goes: [],
        hasRun: false,
        done: [...juno.done, ...juno.goes],
      })
    : juno;
};

const turnsOf = (steps: readonly Step[]) => {
  const { waits, goes, hasRun, said } = steps.reduce(after, ASLEEP);

  // What only a person waits for costs the agent nothing.
  const isCharged = goes.some((each) => each !== 'a person');

  return { waits, goes, hasRun, said, reserved: isCharged ? 50 : 0 };
};

// Every sequence in which each step but the last changes something.
const walks = (juno: Juno, most: number): (readonly Step[])[] =>
  most === 0
    ? [[]]
    : [
        [],
        ...STEPS.flatMap((step) => {
          const next = after(juno, step);

          return JSON.stringify(next) === JSON.stringify(juno)
            ? [[step]]
            : walks(next, most - 1).map((rest) => [step, ...rest]);
        }),
      ];

const HISTORIES = walks(ASLEEP, 7);

// ---- What becomes of it ----

const isCause = (key: string): key is Cause =>
  CAUSES.some((each) => each === key);

class Living {
  private readonly work = new AgentWork(
    new Date('2027-01-04T12:00:00.000Z'),
    50,
  );

  private runs = 0;

  async goes(step: Step): Promise<void> {
    const { work } = this;
    const comes = COMES[step];
    const closes = CLOSES[step];

    work.now = new Date(work.now.getTime() + MINUTE);

    if (comes) {
      await work.wakes({
        agentId: JUNO,
        place: { kind: 'main' },
        cause: {
          kind: KINDS[comes],
          key: comes,
          subject: comes,
          instruction: null,
        },
      });
    } else if (closes) {
      await work.closes(closes);
    } else if (step === 'its run begins') {
      await this.begins();
    } else {
      await this.ends();
    }

    await work.delivered();
  }

  get turns() {
    const { wakeUps, spends, told } = this.work;
    const inState = (...states: readonly string[]) =>
      wakeUps
        .filter((each) => states.includes(each.state))
        .flatMap((each) => each.causes.map(({ key }) => key));

    return {
      waits: inState('waiting'),
      goes: inState('admitted', 'started'),
      hasRun: inState('started').length > 0,
      said: told.flatMap((event) => {
        if (
          event.kind !== 'wake-up.admitted' &&
          event.kind !== 'wake-up.cancelled'
        ) {
          return [];
        }

        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        const { causes } = event as unknown as {
          readonly causes: readonly { readonly key: string }[];
        };
        const names = causes
          .map(({ key }) => (isCause(key) ? key : 'something else'))
          .join(' + ');

        return [
          event.kind === 'wake-up.admitted'
            ? `goes for ${names}`
            : `not for ${names}`,
        ];
      }),
      reserved: spends
        .flatMap((each) => each.charges)
        .filter((each) => each.state === 'reserved')
        .reduce((sum, each) => sum + Math.round(each.dollars * 100), 0),
    };
  }

  private get run(): string {
    return `run_${this.runs}`;
  }

  private async begins(): Promise<void> {
    const admitted = this.work.wakeUps.find(
      (each) => each.state === 'admitted',
    );

    if (admitted) {
      this.runs += 1;
      this.work.runIs(this.run, { started: true, ended: false });
      await this.work.starts(admitted.id.value, this.run);
    }
  }

  private async ends(): Promise<void> {
    if (this.work.wakeUps.some((each) => each.state === 'started')) {
      this.work.runIs(this.run, { started: true, ended: true });
      await this.work.ends(this.run);
      this.work.costs(this.run, {
        harness: { amount: 0.1, currency: 'USD' },
        metered: { calls: 0, cost: null },
      });
    }
  }
}

const RULE = 'it wakes up for what is still open, and for nothing else';

oracleProperty({
  id: 'agent-closed-questions',
  law: {
    statement:
      'An agent does not wake up for a question that is closed before the agent has a run for it, also when its turn had come already. Whatever else the same wake-up is for stays. With nothing left the wake-up is cancelled, what was reserved for it is free again, and the next one goes. With only a person left it goes on, and what was reserved is free again too. A run that began goes on. A question that comes again after it was closed wakes the agent again, unless a run had it already.',
    authority:
      'The owner’s plan for reliable agents, section 3, of 2026-12-29: when Work hears that the wake-up may go, it is cancelled if people already have the question, and the $0.50 goes back. The glossary of CONTRIBUTING.md on wake-up cause: the same one wakes the agent once. WakeUp.isCharged: “Something else woke the agent too, so its cost counts against the ceiling.”',
    limits:
      'One agent, its team chat, two questions, one task that ended, one person, a ceiling that is far away, one server, and events that come at once. Other places and orders are in agent-wake-ups, several servers in agent-wake-ups-meanwhile and agent-wake-up-crashes. Which questions are closed is in work-closed-questions.',
  },
  owns: [
    'src/contexts/agents/domain/aggregates/wake-up.aggregate.ts#WakeUp.questionClosed',
    'src/contexts/agents/application/services/agent-wake-ups.service.ts#AgentWakeUps.questionClosed',
    'src/contexts/agents/application/services/run-charges.service.ts#RunCharges.close',
  ],
  histories: HISTORIES,
  label: (steps) => steps.join(', ') || 'nothing happens',
  resolve: (steps: readonly Step[]) => steps,
  model: turnsOf,
  driver: noting(async (steps, observe) => {
    const juno = new Living();

    for (const step of steps) {
      await juno.goes(step);
    }

    observe('turns', juno.turns);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('turns', RULE, seen(observations, 'turns'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it wakes up for a question that is closed',
      law: RULE,
      history: {
        enumerated: HISTORIES.findIndex(
          (steps) => steps.join() === 'question 1 comes,question 1 is closed',
        ),
      },
      corrupt: saying('turns', turnsOf(['question 1 comes'])),
    },
  ],
});
