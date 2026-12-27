// What a person pays who generates a failed change stack again, when servers are lost and another stack shows the same change.
//
//   failed + asked again    // → one session, under a number that was never used
//   that session gives nothing    // → failed again, and nothing more is asked for
//   asked again while it generates, or by two people at once    // → refused, and no second session
//   its server is lost    // → the next one goes on with the same session
//   another stack of the change is ready    // → its layers, and no session
//   another one is being drafted    // → it waits for that one, and still has its session when that fails
import { GenerateChangeStackAgainCommand } from '@change-review/application/commands/generate-change-stack-again.command';
import { GenerateChangeStackAgainHandler } from '@change-review/application/commands/handlers/generate-change-stack-again.handler';
import type { ChangeStackGeneratorPort } from '@change-review/application/ports/change-stack-generator.port';
import type { DiffReaderPort } from '@change-review/application/ports/diff-reader.port';
import { SESSION_WAITING } from '@change-review/application/ports/session-waiting';
import type { SymbolIndexerPort } from '@change-review/application/ports/symbol-indexer.port';
import { GenerateChangeStack } from '@change-review/application/services/generate-change-stack.service';
import { RedraftChangeStack } from '@change-review/application/services/redraft-change-stack.service';
import type { TeamWorkAccess } from '@change-review/application/services/team-work-access.service';
import { WorkChangeStacks } from '@change-review/application/services/work-change-stacks.service';
import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import type { StackCheckRepository } from '@change-review/domain/repositories/stack-check.repository';
import type { CodeReading } from '@change-review/domain/services/code-reading';
import { SessionFailure } from '@change-review/domain/value-objects/session-failure.vo';
import type { DraftedCohort } from '@change-review/domain/value-objects/stack-cohort.vo';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { differs, oracleProperty, pass } from '@tanstack/oracles';

import { begunStack, SILENT, stacksInMemory } from './change-stacks-in-memory';
import { noting, saying, seen, sequences } from './histories';

const NAMES = ['first', 'second'] as const;

type Name = (typeof NAMES)[number];

// `loses its server`: every server that looks at a session dies before it saves what it saw. `and its server is lost`:
// the server that takes up the click asks for the session and dies.
const STEPS = [
  'first again',
  'second again',
  'first again twice at once',
  'both again at once',
  'first again, and its server is lost',
  'loses its server',
  'sessions give nothing',
  'sessions break the rules',
  'sessions give layers',
] as const;

type Step = (typeof STEPS)[number];

interface History {
  // Whether the first stack is drafted for the first time, alone, or both failed before their sessions were counted.
  readonly begins: 'new' | 'failed';
  readonly steps: readonly Step[];
}

const NOTHING: Step = 'sessions give nothing';

const HISTORIES: readonly History[] = [
  ...sequences(STEPS, 4).map((steps): History => ({ begins: 'failed', steps })),
  // Spotlight's own four sessions first, of which any may lose its server or be asked for again.
  ...sequences<Step>(
    [NOTHING, 'first again', 'loses its server', 'sessions break the rules'],
    3,
  ).flatMap((last) =>
    [0, 1, 4].map((failures): History => ({
      begins: 'new',
      steps: [...Array.from({ length: failures }, () => NOTHING), ...last],
    })),
  ),
];

// ---- What the rule says, for stacks that failed.

interface Modelled {
  readonly state: 'failed' | 'waits' | 'drafted' | 'ready';
  readonly sessions: number;
  readonly losses: number;
  // Whether it is known to be drafted for more than half an hour. Every lost server takes longer than that, but one that
  // dies before it says that it asked leaves no time behind.
  readonly long: boolean;
}

type Model = Readonly<Record<Name, Modelled>>;

const otherOf = (name: Name): Name => (name === 'first' ? 'second' : 'first');

const FAILED: Modelled = {
  state: 'failed',
  sessions: 0,
  losses: 0,
  long: false,
};

const asks = (stack: Modelled): Modelled => ({
  state: 'drafted',
  sessions: stack.sessions + 1,
  losses: 0,
  long: false,
});

// Four servers may take up one job.
const lost = (stack: Modelled, asksNow: boolean): Modelled =>
  stack.losses === 3
    ? { ...stack, state: 'failed', losses: 0 }
    : { ...stack, losses: stack.losses + 1, long: !asksNow };

// One waits while another is drafted, for half an hour.
const goesOn = (model: Model): Model => {
  const waiting = NAMES.find((name) => model[name].state === 'waits');

  if (!waiting) {
    return model;
  }
  const { state, long } = model[otherOf(waiting)];

  if (state === 'ready') {
    return { ...model, [waiting]: { ...model[waiting], state: 'ready' } };
  }

  return state === 'drafted' && !long
    ? model
    : { ...model, [waiting]: asks(model[waiting]) };
};

const clicked = (model: Model, name: Name): Model => {
  const stack = model[name];

  return stack.state === 'failed'
    ? goesOn({ ...model, [name]: { ...stack, state: 'waits', losses: 0 } })
    : model;
};

const settled = (model: Model, to: 'failed' | 'ready'): Model => {
  const of = (stack: Modelled): Modelled =>
    stack.state === 'drafted' ? { ...stack, state: to, losses: 0 } : stack;

  return goesOn({ first: of(model.first), second: of(model.second) });
};

const loses = (model: Model, before: Model = model): Model => {
  const of = (name: Name): Modelled =>
    model[name].state === 'drafted'
      ? lost(model[name], model[name].sessions > before[name].sessions)
      : model[name];

  return goesOn({ first: of('first'), second: of('second') });
};

const after = (model: Model, step: Step): Model => {
  switch (step) {
    case 'first again':
    case 'first again twice at once':
      return clicked(model, 'first');
    case 'second again':
      return clicked(model, 'second');
    case 'both again at once':
      // One of them is drafted, and which one makes no difference to what is paid.
      return clicked(clicked(model, 'first'), 'second');
    case 'first again, and its server is lost':
      return loses(clicked(model, 'first'), model);
    case 'loses its server':
      return loses(model);
    case 'sessions give nothing':
    case 'sessions break the rules':
      return settled(model, 'failed');
    case 'sessions give layers':
      return settled(model, 'ready');
  }
};

const saidOf = (model: Model) =>
  NAMES.map((name) => {
    const { state, sessions } = model[name];

    return `${state === 'waits' || state === 'drafted' ? 'generating' : state}, ${sessions}`;
  }).join('; ');

const modelled = ({ steps }: History): readonly string[] => {
  let model: Model = { first: FAILED, second: FAILED };

  return steps.map((step) => {
    model = after(model, step);

    return `${step}: ${saidOf(model)}`;
  });
};

// ---- The code.

const MINUTE = 60_000;

const draftOf = (hunks: readonly number[]): readonly DraftedCohort[] => [
  {
    kind: 'change',
    title: 'Sign messages',
    intent: 'Sign messages as their member',
    layers: hunks.map((hunk) => ({
      title: `Sign ${hunk}`,
      summary: 'Signs them',
      dependsOn: [],
      hunks: [{ hunk: `h${hunk}` }],
      notes: [{ path: hunk === 1 ? 'a.ts' : 'b.ts', note: 'Why it changes' }],
      questions: [],
    })),
  },
];

const GIVES: Partial<
  Record<Step, Awaited<ReturnType<ChangeStackGeneratorPort['generate']>>>
> = {
  'sessions give nothing': {
    status: 'failed',
    failure: SessionFailure.of('run-failed'),
  },
  'sessions break the rules': {
    status: 'drafted',
    cohorts: draftOf([1]),
    usage: null,
  },
  'sessions give layers': {
    status: 'drafted',
    cohorts: draftOf([1, 2]),
    usage: null,
  },
};

interface Ran {
  readonly said: readonly string[];
  // How often each stack was asked for again with success, and what a refusal was that is no clear answer.
  readonly accepted: Readonly<Record<Name, number>>;
  readonly unclear: readonly string[];
  readonly sessions: Readonly<Record<Name, number>>;
  readonly unasked: readonly string[];
}

const run = async ({ begins, steps }: History): Promise<Ran> => {
  let now = Date.UTC(2026, 11, 16, 10);
  const clock = { now: () => new Date(now), sleep: async () => undefined };
  const stacks = stacksInMemory();
  const sessions = new Map<string, Step | null>();
  const asked = { first: 0, second: 0 };
  const accepted = { first: 0, second: 0 };
  const unclear: string[] = [];
  const unasked: string[] = [];
  const nameOf = (stack: Pick<ChangeStack, 'id'>): Name =>
    stack.id.value === 'first' ? 'first' : 'second';

  const generator: ChangeStackGeneratorPort = {
    generate: async ({ round }) => {
      const key = `${round.stackId.value} ${round.redrafting ? 'mends' : 'drafts'} ${round.attempt}`;
      const gave = sessions.get(key);

      if (gave === undefined) {
        const name = nameOf({ id: round.stackId });

        sessions.set(key, null);
        asked[name] += 1;

        // What it may ask for by itself, and one for each time a person asked.
        if (asked[name] > accepted[name] + (begins === 'new' ? 4 : 0)) {
          unasked.push(key);
        }
      }

      return (gave && GIVES[gave]) ?? SESSION_WAITING;
    },
  };
  let last: Promise<unknown> = Promise.resolve();
  const generating = new GenerateChangeStack(
    stacks.repository,
    generator,
    partial<DiffReaderPort>({}),
    partial<CodeReading>({}),
    partial<SymbolIndexerPort>({}),
    {
      stackingFor: (_, work) => {
        const mine = last.then(work);
        last = mine.catch(() => undefined);

        return mine;
      },
    },
    { generate: () => 'unused' },
    clock,
    SILENT,
  );
  const server = new WorkChangeStacks(
    stacks.repository,
    partial<StackCheckRepository>({ find: async () => null }),
    { inTransaction: <T,>(work: () => Promise<T>) => work() },
    generating,
    new RedraftChangeStack(stacks.repository, generator, clock, SILENT),
    clock,
    SILENT,
    { report: () => undefined },
    telemetryInMemory(),
  );
  const handler = new GenerateChangeStackAgainHandler(
    partial<TeamWorkAccess>({ actingOnStack: async () => undefined }),
    stacks.repository,
  );

  const again = async (name: Name): Promise<void> => {
    try {
      // Counted first, as a server may take it up before the person hears of it.
      accepted[name] += 1;
      await handler.execute(
        new GenerateChangeStackAgainCommand('team_1', name, 'user_1'),
      );
    } catch (error) {
      accepted[name] -= 1;

      if (!(error instanceof ApplicationError) || error.kind !== 'conflict') {
        unclear.push(String(error));
      }
    }
  };
  // Long enough for the pause after any failed draft, and shorter than one stack waits for another.
  const looks = async (): Promise<void> => {
    for (let minute = 0; minute < 5; minute += 1) {
      await server.processDue();
      await server.idle();
      now += MINUTE;
    }
  };
  const losesServer = async (): Promise<void> => {
    now += MINUTE;

    for (const { id } of stacks.all()) {
      const due = await stacks.repository.find(id);

      if (
        !due?.hasPendingJob ||
        !due.job.isDue(clock.now()) ||
        due.jobExhausted
      ) {
        continue;
      }
      await stacks.repository.save(due.leaseJob(clock.now()));
      const leased = await stacks.repository.find(id);

      if (leased && !(await generating.letTwinGoFirst(leased))) {
        await generating.generated(leased);
      }
    }
    now += 31 * MINUTE;
  };

  for (const name of begins === 'new' ? NAMES.slice(0, 1) : NAMES) {
    const begun = begunStack(name, clock.now()).want();

    await stacks.repository.add(
      begins === 'new' ? begun : begun.stopUndrafted(clock.now()),
    );

    // The sessions it had before are still known, though the stack does not tell their numbers.
    for (let number = 1; begins === 'failed' && number <= 4; number += 1) {
      sessions.set(`${name} drafts ${number}`, NOTHING);
    }
    now += 1;
  }
  await looks();

  const said: string[] = [];

  for (const step of steps) {
    switch (step) {
      case 'first again':
        await again('first');
        break;
      case 'second again':
        await again('second');
        break;
      case 'first again twice at once':
        await Promise.all([again('first'), again('first')]);
        break;
      case 'both again at once':
        await Promise.all([again('first'), again('second')]);
        break;
      case 'first again, and its server is lost':
        await again('first');
        await losesServer();
        break;
      case 'loses its server':
        await losesServer();
        break;
      case 'sessions give nothing':
      case 'sessions break the rules':
      case 'sessions give layers':
        for (const [key, gave] of sessions) {
          sessions.set(key, gave ?? step);
        }
    }
    await looks();
    said.push(
      `${step}: ${NAMES.map((name) => {
        const stack = stacks.all().find((each) => nameOf(each) === name);

        return `${stack?.state ?? 'none'}, ${asked[name]}`;
      }).join('; ')}`,
    );
  }

  return { said, accepted, unclear, sessions: asked, unasked };
};

oracleProperty<History, { readonly said: readonly string[] | null }>({
  id: 'change-review-generated-again',
  law: {
    statement:
      'Each time a person generates a failed change stack again costs one session at most. A stack never costs more than four sessions that Spotlight asks for by itself and one for each time a person was heard. A person is heard only when the stack failed: while it generates and once it is ready they are refused, and of two at once one is heard. A session that gives nothing or breaks the rules ends it, and a lost server never costs another session: after the fourth lost server the stack fails. The new session has a number that was never used, so its layers count. When another stack of the change is ready, its layers are taken and there is no session. When another one is being drafted, the stack waits for that one for half an hour, takes its layers, and still has its own session when the other gives nothing.',
    authority:
      'The owner of the product: one paid session for each click, never more, and nothing starts by itself. That stacks of one change share a draft is the law of change-review-shared-drafts.',
    limits:
      'Two stacks of one change that failed, with every history of up to four steps, and one new stack that uses up its own four sessions or some of them. One server at a time looks once a minute, and a lost one dies after it asked. Who may ask is in the specs of the handler, real transactions and the sessions of a harness are in the database tests, and a session that is silent for a day is in the spec of the stack.',
  },
  owns: [
    'src/contexts/change-review/application/commands/handlers/generate-change-stack-again.handler.ts#GenerateChangeStackAgainHandler.execute',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.generateAgain',
    'src/contexts/change-review/domain/value-objects/drafting-job.vo.ts#DraftingJob.again',
  ],
  histories: HISTORIES,
  label: ({ begins, steps }) => `${begins}; ${steps.join('; ')}`,
  model: (history) => ({
    said: history.begins === 'failed' ? modelled(history) : null,
  }),
  driver: noting(async (history, observe) => {
    const ran = await run(history);

    observe('said', ran.said);
    observe('unasked', ran.unasked);
    observe('unclear', ran.unclear);
  }),
  check: (_history, observations, expected) =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'unasked',
      'four sessions by itself at most, and one for each time a person was heard',
      seen(observations, 'unasked'),
      [],
    ) ??
    differs(
      'unclear',
      'who is not heard is told why',
      seen(observations, 'unclear'),
      [],
    ) ??
    differs(
      'said',
      'the state and the sessions of each stack after each step',
      seen(observations, 'said'),
      expected.said ?? seen(observations, 'said'),
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'a session nobody asked for',
      law: 'four sessions by itself at most, and one for each time a person was heard',
      history: { enumerated: 1 },
      corrupt: saying('unasked', ['first drafts 6']),
    },
    {
      name: 'a person who gets no clear answer',
      law: 'who is not heard is told why',
      history: { enumerated: 1 },
      corrupt: saying('unclear', ['Error']),
    },
    {
      name: 'a click that does nothing',
      law: 'the state and the sessions of each stack after each step',
      history: { enumerated: 1 },
      corrupt: saying('said', ['first again: failed, 0; failed, 0']),
    },
  ],
});
