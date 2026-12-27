// What a person pays who generates a failed change stack again, when servers are lost and another stack shows the same change.
//
//   failed + asked again    // → one session, under a number that was never used
//   that session gives nothing    // → failed again, and nothing more is asked for
//   asked again while it generates, or by two people at once    // → refused, and no second session
//   its server is lost    // → the next one goes on with the same session
//   another stack of the change is ready    // → its layers, and no session
//   another one is being drafted    // → it waits for that one, and still has its session when that fails
//   another one took its layers    // → they lead to no more sessions there either, through however many copies
//   another one is held    // → it stays held, and takes the layers once it is wanted for a reason of its own
import { GenerateChangeStackAgainCommand } from '@change-review/application/commands/generate-change-stack-again.command';
import { GenerateChangeStackAgainHandler } from '@change-review/application/commands/handlers/generate-change-stack-again.handler';
import { StackCheckReactions } from '@change-review/application/events/handlers/stack-check-reactions.handler';
import type { ChangeStackGeneratorPort } from '@change-review/application/ports/change-stack-generator.port';
import type { DiffReaderPort } from '@change-review/application/ports/diff-reader.port';
import { SESSION_WAITING } from '@change-review/application/ports/session-waiting';
import type { SymbolIndexerPort } from '@change-review/application/ports/symbol-indexer.port';
import type {
  ReviewedTask,
  WorkPort,
} from '@change-review/application/ports/work.port';
import { GenerateChangeStack } from '@change-review/application/services/generate-change-stack.service';
import { HeldStacks } from '@change-review/application/services/held-stacks.service';
import { RedraftChangeStack } from '@change-review/application/services/redraft-change-stack.service';
import type { TeamWorkAccess } from '@change-review/application/services/team-work-access.service';
import { WorkChangeStacks } from '@change-review/application/services/work-change-stacks.service';
import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import type { StackCheck } from '@change-review/domain/aggregates/stack-check.aggregate';
import { ChangeStackCompleted } from '@change-review/domain/events/change-stack-completed.event';
import { ChangeStackRedrafted } from '@change-review/domain/events/change-stack-redrafted.event';
import { ChangeStackRedraftingEnded } from '@change-review/domain/events/change-stack-redrafting-ended.event';
import { StackCheckLayersFailed } from '@change-review/domain/events/stack-check-layers-failed.event';
import type { StackCheckRepository } from '@change-review/domain/repositories/stack-check.repository';
import type { CodeReading } from '@change-review/domain/services/code-reading';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { CheckRequest } from '@change-review/domain/value-objects/check-request.vo';
import { SessionFailure } from '@change-review/domain/value-objects/session-failure.vo';
import { StackCheckId } from '@change-review/domain/value-objects/stack-check-id.vo';
import type { DraftedCohort } from '@change-review/domain/value-objects/stack-cohort.vo';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { differs, oracleProperty, pass } from '@tanstack/oracles';

import {
  begunStack,
  SILENT,
  stacksInMemory,
  TASK,
} from './change-stacks-in-memory';
import { noting, saying, seen, sequences } from './histories';

const NAMES = ['first', 'second'] as const;

type Name = (typeof NAMES)[number] | 'third';

// `loses its server`: every server that looks at a session dies before it saves what it saw. `and its server is lost`:
// the server that takes up the click asks for the session and dies.
const CLICKS = [
  'first again',
  'second again',
  'first again twice at once',
  'both again at once',
  'first again, and its server is lost',
] as const;

const STEPS = [
  ...CLICKS,
  'loses its server',
  'sessions give nothing',
  'sessions break the rules',
  'sessions give layers',
] as const;

// What else makes Spotlight draft a held stack.
const WANTS = ['someone opens the second', 'the agent stops'] as const;

type Step =
  | (typeof STEPS)[number]
  | (typeof WANTS)[number]
  | 'someone opens the third'
  | 'only the first gets layers';

interface History {
  // Whether the first stack is drafted for the first time, alone, or both failed before their sessions were counted.
  readonly begins: 'new' | 'failed';
  readonly steps: readonly Step[];
  // A second stack that is held, as nobody looked at it yet, instead of one that failed.
  readonly held?: {
    readonly than: 'older' | 'newer';
    // Whether a layer of every draft fails its check, or the layers break the rules for the code of the held stack.
    readonly but: 'all is well' | 'a layer fails' | 'they do not fit';
  };
  // A second stack that Spotlight drafts by itself, newer than the first, and maybe a third one that is held.
  readonly drafting?: {
    readonly third: 'none' | 'oldest' | 'newest';
    // As above, with the code of the second stack.
    readonly but: 'all is well' | 'a layer fails' | 'they do not fit';
  };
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
  // A held stack of the same change, up to all the sessions that Spotlight could ask for to draft and to mend it.
  ...(['older', 'newer'] as const).flatMap((than) =>
    (['all is well', 'a layer fails', 'they do not fit'] as const).flatMap(
      (but) =>
        sequences<Step>(
          [
            'first again',
            'first again, and its server is lost',
            ...WANTS,
            NOTHING,
            'sessions give layers',
          ],
          3,
        ).flatMap((steps) =>
          [0, 5].map((more): History => ({
            begins: 'failed',
            held: { than, but },
            steps: [...steps, ...Array.from({ length: more }, () => NOTHING)],
          })),
        ),
    ),
  ),
  // A stack that Spotlight drafts by itself, for the first time or for the last, and all sessions that could mend one.
  ...(['none', 'oldest', 'newest'] as const).flatMap((third) =>
    (['all is well', 'a layer fails', 'they do not fit'] as const).flatMap(
      (but) =>
        sequences<Step>(
          [
            'first again',
            'first again, and its server is lost',
            'only the first gets layers',
            NOTHING,
            'sessions give layers',
            third === 'none' ? 'loses its server' : 'someone opens the third',
          ],
          3,
        ).flatMap((steps) =>
          [0, 2, 3].map((failures): History => ({
            begins: 'failed',
            drafting: { third, but },
            steps: [
              ...Array.from({ length: failures }, () => NOTHING),
              ...steps,
              ...Array.from({ length: 5 }, () => NOTHING),
            ],
          })),
        ),
    ),
  ),
];

// ---- What the rule says, for stacks that failed.

interface Modelled {
  readonly state: 'none' | 'failed' | 'waits' | 'drafted' | 'ready';
  // The number of the session it is in when Spotlight asked for that by itself, null when a person did.
  readonly own: number | null;
  readonly sessions: number;
  readonly losses: number;
  // Whether it is known to be drafted for more than half an hour. Every lost server takes longer than that, but one that
  // dies before it says that it asked leaves no time behind.
  readonly long: boolean;
}

type Two = (typeof NAMES)[number];

type Model = Readonly<Record<Two, Modelled>>;

const otherOf = (name: Two): Two => (name === 'first' ? 'second' : 'first');

const FAILED: Modelled = {
  state: 'failed',
  own: null,
  sessions: 0,
  losses: 0,
  long: false,
};

const asks = (stack: Modelled): Modelled => ({
  state: 'drafted',
  own: null,
  sessions: stack.sessions + 1,
  losses: 0,
  long: false,
});

const OWN_SESSIONS = 4;

// Four servers may take up one job. The sessions that Spotlight asked for before count as well.
const lost = (stack: Modelled, asksNow: boolean): Modelled =>
  stack.losses + (stack.own ?? 1) === OWN_SESSIONS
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

const clicked = (model: Model, name: Two): Model => {
  const stack = model[name];

  return stack.state === 'failed'
    ? goesOn({ ...model, [name]: { ...stack, state: 'waits', losses: 0 } })
    : model;
};

// After a session of its own that gave nothing, Spotlight asks for another. Every lost server took one of those away.
const askedAnew = (stack: Modelled): Modelled | null => {
  const next = (stack.own ?? OWN_SESSIONS) + Math.max(stack.losses, 1);

  return next <= OWN_SESSIONS ? { ...asks(stack), own: next } : null;
};

const settled = (model: Model, to: 'failed' | 'ready'): Model => {
  const of = (stack: Modelled): Modelled =>
    stack.state === 'drafted'
      ? ((to === 'failed' ? askedAnew(stack) : null) ?? {
          ...stack,
          state: to,
          losses: 0,
        })
      : stack;

  return goesOn({ first: of(model.first), second: of(model.second) });
};

const loses = (model: Model, before: Model = model): Model => {
  const of = (name: Two): Modelled =>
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
    case 'someone opens the second':
    case 'the agent stops':
    case 'someone opens the third':
    case 'only the first gets layers':
      return model;
  }
};

const REFUSED = {
  waits: 'it generates',
  drafted: 'it generates',
  ready: 'it is ready',
} as const;

// What each person is told: that they were heard, or why not.
const answerTo = ({ state }: Modelled): string =>
  state === 'failed' || state === 'none' ? 'heard' : REFUSED[state];

const answersTo = (model: Model, step: Step): readonly string[] => {
  switch (step) {
    case 'first again':
    case 'first again, and its server is lost':
      return [answerTo(model.first)];
    case 'second again':
      return [answerTo(model.second)];
    case 'first again twice at once':
      // No server looked between the two, so the second is told so even when layers are there to take.
      return [
        answerTo(model.first),
        model.first.state === 'failed'
          ? REFUSED.drafted
          : answerTo(model.first),
      ];
    case 'both again at once':
      return [answerTo(model.first), answerTo(model.second)];
    case 'loses its server':
    case 'sessions give nothing':
    case 'sessions break the rules':
    case 'sessions give layers':
    case 'someone opens the second':
    case 'the agent stops':
    case 'someone opens the third':
    case 'only the first gets layers':
      return [];
  }
};

const saidOf = (model: Model) =>
  NAMES.map((name) => {
    const { state, sessions } = model[name];

    return `${state === 'waits' || state === 'drafted' ? 'generating' : state}, ${sessions}`;
  }).join('; ');

const told = (answers: readonly string[]): string =>
  answers.length === 0 ? '' : ` (${answers.join(', ')})`;

const NEW: Modelled = { ...asks(FAILED), own: 1 };

const modelled = ({ begins, steps }: History): readonly string[] => {
  let model: Model =
    begins === 'new'
      ? { first: NEW, second: { ...FAILED, state: 'none' } }
      : { first: FAILED, second: FAILED };

  return steps.map((step) => {
    const answers = answersTo(model, step);
    model = after(model, step);

    return `${step}${told(answers)}: ${saidOf(model)}`;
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
  // After each step: how many people were heard, all sessions, whether a stack is still held, and whether a session that a
  // person asked for gave layers.
  readonly after: readonly {
    readonly heard: number;
    readonly sessions: number;
    readonly held: boolean;
    readonly gaveLayers: boolean;
  }[];
}

const CHECKER = RunnerId.of('checker_1');

// The checks as they are stored, and a runner that runs each one at once.
const checksInMemory = (fails: boolean, now: () => Date) => {
  const stored = new Map<string, StackCheck>();
  const events: DomainEvent[] = [];
  const keeps = async (check: StackCheck): Promise<void> => {
    stored.set(check.stackId.value, check);
    events.push(...check.pullEvents());
  };

  return {
    events,
    repository: partial<StackCheckRepository>({
      add: keeps,
      save: keeps,
      find: async (id) => stored.get(id.stackId.value) ?? null,
    }),
    ran: async (
      stackOf: (id: ChangeStackId) => Promise<ChangeStack | null>,
    ) => {
      for (const check of stored.values()) {
        const stack = await stackOf(check.stackId);

        if (!stack || !check.claimableAt(now())) {
          continue;
        }
        const planned = check.plannedFrom(stack);

        await keeps(
          check.claimedFor(CHECKER, RunnerOffer.none(), now()).recordResult(
            CHECKER,
            planned,
            planned.steps.map(({ id: step }) => ({
              step,
              passed: !fails || step !== planned.layers[0],
              output: '',
              durationMs: 1,
            })),
            now(),
          ),
        );
      }
    },
  };
};

// Without the clicks, it is what Spotlight does by itself in the same time.
const run = async (
  { begins, steps, held, drafting }: History,
  hears = true,
): Promise<Ran> => {
  let now = Date.UTC(2026, 11, 16, 10);
  const clock = { now: () => new Date(now), sleep: async () => undefined };
  const stacks = stacksInMemory();
  const sessions = new Map<string, Step | null>();
  const asked = { first: 0, second: 0, third: 0 };
  const accepted = { first: 0, second: 0, third: 0 };
  const unclear: string[] = [];
  const unasked: string[] = [];
  const nameOf = (stack: Pick<ChangeStack, 'id'>): Name =>
    stack.id.value === 'first' || stack.id.value === 'third'
      ? stack.id.value
      : 'second';

  const generator: ChangeStackGeneratorPort = {
    generate: async ({ round }) => {
      const key = `${round.stackId.value} ${round.redrafting ? 'mends' : 'drafts'} ${round.attempt}`;
      const gave = sessions.get(key);

      if (gave === undefined) {
        const name = nameOf({ id: round.stackId });

        sessions.set(key, null);
        asked[name] += 1;

        // What it may ask for by itself, and one for each time a person asked.
        if (drafting) {
          const alike = [...sessions.keys()].filter((each) =>
            each.startsWith(key.slice(0, key.lastIndexOf(' '))),
          );

          if (
            name === 'first'
              ? round.redrafting || asked.first > accepted.first
              : alike.length > OWN_SESSIONS
          ) {
            unasked.push(key);
          }
        } else if (
          !held &&
          asked[name] > accepted[name] + (begins === 'new' ? OWN_SESSIONS : 0)
        ) {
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
  const but = held?.but ?? drafting?.but;
  const checks = checksInMemory(but === 'a layer fails', clock.now);
  const redrafting = new RedraftChangeStack(
    stacks.repository,
    generator,
    clock,
    SILENT,
  );
  const server = new WorkChangeStacks(
    stacks.repository,
    checks.repository,
    { inTransaction: <T,>(work: () => Promise<T>) => work() },
    generating,
    redrafting,
    clock,
    SILENT,
    { report: () => undefined },
    telemetryInMemory(),
  );
  const handler = new GenerateChangeStackAgainHandler(
    partial<TeamWorkAccess>({ actingOnStack: async () => undefined }),
    stacks.repository,
  );

  const reactions = new StackCheckReactions(
    checks.repository,
    stacks.repository,
    clock,
  );
  const holding = new HeldStacks(
    stacks.repository,
    partial<WorkPort>({
      task: async () =>
        partial<ReviewedTask>({ working: false, currentRunId: null }),
    }),
  );
  // What the subscribers of the app do with each event.
  const delivered = async (): Promise<void> => {
    await checks.ran((id) => stacks.repository.find(id));

    for (;;) {
      const event = stacks.events.shift() ?? checks.events.shift();

      if (!event) {
        return;
      }
      if (event instanceof ChangeStackCompleted) {
        await reactions.onCompleted(event);
        await holding.drafted(event.stackId);
      } else if (event instanceof ChangeStackRedrafted) {
        await reactions.onRedrafted(event.stackId);
      } else if (event instanceof ChangeStackRedraftingEnded) {
        await reactions.onRedraftingEnded(event.stackId);
      } else if (event instanceof StackCheckLayersFailed) {
        await reactions.onLayersFailed(event.checkId.stackId);
      }
      await checks.ran((id) => stacks.repository.find(id));
    }
  };

  // What the person is told.
  const again = async (name: Name): Promise<string> => {
    if (!hears) {
      return 'no click';
    }
    try {
      // Counted first, as a server may take it up before the person hears of it.
      accepted[name] += 1;
      await handler.execute(
        new GenerateChangeStackAgainCommand('team_1', name, 'user_1'),
      );

      return 'heard';
    } catch (error) {
      accepted[name] -= 1;

      if (!(error instanceof ApplicationError) || error.kind !== 'conflict') {
        unclear.push(String(error));
      }

      return /already generating/.test(String(error))
        ? REFUSED.drafted
        : /is ready/.test(String(error))
          ? REFUSED.ready
          : String(error);
    }
  };
  // One person at a time is told what is true at that time.
  const alone = async (): Promise<string> => {
    const found = await stacks.repository.find(ChangeStackId.of('first'));
    const right =
      found?.state === 'failed'
        ? 'heard'
        : found?.state === 'ready'
          ? REFUSED.ready
          : REFUSED.drafted;
    const answer = await again('first');

    if (hears && answer !== right) {
      unclear.push(`${answer}, though ${right}`);
    }

    return answer;
  };
  // Long enough for the pause after any failed draft, and shorter than one stack waits for another.
  const looks = async (): Promise<void> => {
    for (let minute = 0; minute < 5; minute += 1) {
      await server.processDue();
      await server.idle();
      await delivered();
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

      if (leased?.redrafting) {
        await redrafting.redrafted(
          leased,
          await checks.repository.find(StackCheckId.first(id)),
        );
      } else if (leased && !(await generating.letTwinGoFirst(leased))) {
        await generating.generated(leased);
      }
    }
    now += 31 * MINUTE;
  };

  const named: readonly Name[] =
    drafting && drafting.third !== 'none' ? [...NAMES, 'third'] : NAMES;
  const order: readonly Name[] =
    held?.than === 'older'
      ? ['second', 'first']
      : drafting?.third === 'oldest'
        ? ['third', ...NAMES]
        : named;

  for (const name of begins === 'new' ? NAMES.slice(0, 1) : order) {
    const isHeld = name === 'third' || (held && name === 'second');
    const isOwn = drafting && name === 'second';
    const begun = begunStack(name, clock.now(), [], {
      request: but && CheckRequest.of('npm test', null),
      bound: name === 'second' && but === 'they do not fit',
    });

    await stacks.repository.add(
      isHeld
        ? begun
        : begins === 'new' || isOwn
          ? begun.want()
          : begun.want().stopUndrafted(clock.now()),
    );

    // The sessions it had before are still known, though the stack does not tell their numbers.
    for (
      let number = 1;
      begins === 'failed' && !isHeld && !isOwn && number <= OWN_SESSIONS;
      number += 1
    ) {
      sessions.set(`${name} drafts ${number}`, NOTHING);
    }
    now += 1;
  }
  await looks();

  const said: string[] = [];
  const outcomes: Ran['after'][number][] = [];

  for (const step of steps) {
    const answers: string[] = [];

    switch (step) {
      case 'first again':
        answers.push(await alone());
        break;
      case 'second again':
        answers.push(await again('second'));
        break;
      case 'first again twice at once':
        answers.push(...(await Promise.all([again('first'), again('first')])));
        break;
      case 'both again at once':
        answers.push(...(await Promise.all([again('first'), again('second')])));
        break;
      case 'first again, and its server is lost':
        answers.push(await alone());
        await losesServer();
        break;
      case 'loses its server':
        await losesServer();
        break;
      case 'someone opens the second':
        await holding.viewed([ChangeStackId.of('second')]);
        break;
      case 'someone opens the third':
        await holding.viewed([ChangeStackId.of('third')]);
        break;
      case 'the agent stops':
        await holding.settled(TASK);
        break;
      case 'only the first gets layers':
        for (const [key, gave] of sessions) {
          sessions.set(
            key,
            gave ??
              (key.startsWith('first') ? 'sessions give layers' : NOTHING),
          );
        }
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
      `${step}${told(answers)}: ${named
        .map((name) => {
          const stack = stacks.all().find((each) => nameOf(each) === name);

          return `${stack?.state ?? 'none'}, ${asked[name]}`;
        })
        .join('; ')}`,
    );
    outcomes.push({
      heard: accepted.first + accepted.second,
      sessions: asked.first + asked.second + asked.third,
      held: stacks.all().some((each) => each.held),
      gaveLayers: [...sessions].some(
        ([key, gave]) =>
          key.startsWith('first') && gave === 'sessions give layers',
      ),
    });
  }

  return {
    said,
    accepted,
    unclear,
    sessions: asked,
    unasked,
    after: outcomes,
  };
};

oracleProperty<History, { readonly said: readonly string[] | null }>({
  id: 'change-review-generated-again',
  law: {
    statement:
      'Each time a person generates a failed change stack again costs one session at most. A stack never costs more than four sessions that Spotlight asks for by itself and one for each time a person was heard. A person is heard only when the stack failed: while it generates and once it is ready they are refused, and of two at once one is heard. A session that gives nothing or breaks the rules ends it, and a lost server never costs another session: after the fourth lost server the stack fails. The new session has a number that was never used, so its layers count. When another stack of the change is ready, its layers are taken and there is no session. When another one is being drafted, the stack waits for that one for half an hour, takes its layers, and still has its own session when the other gives nothing. Layers from a session a person asked for lead to no further sessions by themselves, in no stack that copies them, through however many copies: they are not mended, and they release no held stack. So over all the stacks of the change, with those that Spotlight drafts and mends by itself, there is never more than one session for each time a person was heard above what there would be without them, except for what waiting moves: when a stack of Spotlight waited for that session and it gave nothing, its own sessions come later and may be other ones than without the wait, but never more than four to draft and four to mend it. A held stack is never released because a person had another one generated. It is released for the same reasons as without that, but stays held when Spotlight’s own layers would have released it and a person’s came instead.',
    authority:
      'The owner of the product: one paid session for each click, never more, and nothing starts by itself. That stacks of one change share a draft is the law of change-review-shared-drafts.',
    limits:
      'Two stacks of one change that failed, with every history of up to four steps, and one new stack that uses up its own four sessions or some of them. With a held stack, every history of up to three steps, and five failing sessions after each; whether a layer fails its check is the same for every draft, so it says nothing of a held stack that would have had better layers of its own. With a stack that Spotlight drafts by itself for the first, third or fourth time, alone or with a held one, every history of up to three steps and five failing sessions after them. In none of these does waiting move a session to where it gives something else, so the number of sessions is compared without that exception. One server at a time looks once a minute, and a lost one dies after it asked. Who may ask is in the specs of the handler, real transactions and the sessions of a harness are in the database tests, and a session that is silent for a day is in the spec of the stack.',
  },
  owns: [
    'src/contexts/change-review/application/commands/handlers/generate-change-stack-again.handler.ts#GenerateChangeStackAgainHandler.execute',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.generateAgain',
    'src/contexts/change-review/domain/value-objects/drafting-job.vo.ts#DraftingJob.again',
    'src/contexts/change-review/domain/value-objects/drafting-job.vo.ts#DraftingJob.takesFromPerson',
    'src/contexts/change-review/domain/services/held-stacks.ts#heldTwinsOf',
  ],
  histories: HISTORIES,
  label: ({ begins, steps, held, drafting }) =>
    `${begins}${drafting ? `, one is drafted, ${drafting.but}, held: ${drafting.third}` : ''}${held ? `, one held is ${held.than}, ${held.but}` : ''}; ${steps.join('; ')}`,
  // With a stack that is held or drafted by itself, the same code without the clicks says what Spotlight does by itself.
  model: (history) => ({
    said: history.held || history.drafting ? null : modelled(history),
  }),
  driver: noting(async (history, observe) => {
    const ran = await run(history);

    observe('said', ran.said);
    observe('unasked', ran.unasked);
    observe('unclear', ran.unclear);

    const alone =
      history.held || history.drafting ? await run(history, false) : ran;

    observe(
      'too many',
      alone !== ran
        ? ran.after.flatMap(({ heard, sessions }, at) =>
            sessions > (alone.after[at]?.sessions ?? 0) + heard
              ? [`${ran.said[at]}, and ${alone.said[at]} without it`]
              : [],
          )
        : [],
    );
    observe(
      'held otherwise',
      ran.after.flatMap(({ held, gaveLayers }, at) => {
        const opened = history.steps
          .slice(0, at + 1)
          .includes('someone opens the third');
        // The layers of Spotlight's own session would have released it, and those a person paid for do not.
        const staysHeld =
          Boolean(history.drafting) && held && gaveLayers && !opened;

        return staysHeld || held === alone.after[at]?.held
          ? []
          : [ran.said[at]];
      }),
    );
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
      'too many',
      'one session at most for each time a person was heard, over all stacks of the change',
      seen(observations, 'too many'),
      [],
    ) ??
    differs(
      'held otherwise',
      'a held stack is released when it would be without a person, and not before',
      seen(observations, 'held otherwise'),
      [],
    ) ??
    differs(
      'said',
      'what each person is told, and the state and the sessions of each stack after each step',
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
      name: 'a held stack that is drafted because of a click',
      law: 'one session at most for each time a person was heard, over all stacks of the change',
      history: { enumerated: 1 },
      corrupt: saying('too many', ['first again: ready, 1; generating, 1']),
    },
    {
      name: 'a held stack that is released because of a click',
      law: 'a held stack is released when it would be without a person, and not before',
      history: { enumerated: 1 },
      corrupt: saying('held otherwise', ['first again: ready, 1; ready, 0']),
    },
    {
      name: 'a click that does nothing',
      law: 'what each person is told, and the state and the sessions of each stack after each step',
      history: { enumerated: 1 },
      corrupt: saying('said', ['first again (heard): failed, 0; failed, 0']),
    },
  ],
});
