// What a person pays who generates a failed change stack again, when servers are lost and another stack shows the same change.
//
//   failed + asked again    // → one session, under a number that was never used
//   that session gives nothing    // → failed again, and nothing more is asked for
//   asked again while it generates, or by two people at once    // → refused, and no second session
//   its server is lost    // → the next one goes on with the same session
//   another stack of the change is ready    // → its layers, and no session
//   another one is being drafted    // → it waits for that one, and still has its session when that fails
//   another one took its layers    // → they lead to no more sessions there either, through however many copies
//   the next run changes nothing    // → it takes those layers, and they lead to no session there either
//   the next run changes something else    // → drafted and mended as if nobody had asked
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

// `later`: the stacks of all later runs.
type Name = (typeof NAMES)[number] | 'third' | 'later';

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

// The agent goes on, and stops with a new stack.
const RUNS = [
  'the next run changes nothing',
  'the next run changes something else',
] as const;

type Step =
  | (typeof STEPS)[number]
  | (typeof WANTS)[number]
  | (typeof RUNS)[number]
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
    // As above, with the code of the second stack. Its own sessions break its rules as well, or only those of others do.
    readonly but:
      | 'all is well'
      | 'a layer fails'
      | 'they do not fit'
      | 'only its own fit';
  };
  // Only one stack that failed, and later runs of the task.
  readonly later?: { readonly but: 'all is well' | 'a layer fails' };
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
    (
      [
        'all is well',
        'a layer fails',
        'they do not fit',
        'only its own fit',
      ] as const
    ).flatMap((but) =>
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
            // The layers of a click do not fit, so the second stack still gets its own after them.
            ...(but === 'only its own fit'
              ? (['sessions give layers'] as const)
              : []),
            ...Array.from({ length: 5 }, () => NOTHING),
          ],
        })),
      ),
    ),
  ),
  // Later runs, with the same change or another one, and all sessions that could mend their layers.
  ...(['all is well', 'a layer fails'] as const).flatMap((but) =>
    sequences<Step>(
      [
        'first again',
        'first again, and its server is lost',
        ...RUNS,
        NOTHING,
        'sessions give layers',
      ],
      4,
    ).map((steps): History => ({
      begins: 'failed',
      later: { but },
      steps: [...steps, ...Array.from({ length: 5 }, () => NOTHING)],
    })),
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
    case 'the next run changes nothing':
    case 'the next run changes something else':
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
    case 'the next run changes nothing':
    case 'the next run changes something else':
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

// One layer for each of these hunks, in one cohort for each group of them. The layers say which session drafted them, also
// when another stack takes them.
const draftOf = (
  cohorts: readonly (readonly number[])[],
  by: string,
): readonly DraftedCohort[] =>
  cohorts.map((hunks) => ({
    kind: 'change',
    title: `Sign messages ${hunks.join(' and ')}`,
    intent: 'Sign messages as their member',
    layers: hunks.map((hunk) => ({
      title: `Sign ${hunk}`,
      summary: by,
      dependsOn: [],
      hunks: [{ hunk: `h${hunk}` }],
      notes: [{ path: hunk === 1 ? 'a.ts' : 'b.ts', note: 'Why it changes' }],
      questions: [],
    })),
  }));

const drafterOf = (stack: ChangeStack): string | null =>
  stack.state === 'ready'
    ? (stack.cohorts[0]?.layers[0]?.summary ?? null)
    : null;

type Answered = Awaited<ReturnType<ChangeStackGeneratorPort['generate']>>;

const drafts = (
  cohorts: readonly (readonly number[])[],
  by: string,
): Answered => ({
  status: 'drafted',
  cohorts: draftOf(cohorts, by),
  usage: null,
});

// What a session gives after a step, and null when it still works. `apart`: with a cohort for each hunk, which breaks the
// rules for code that belongs in one layer. In one cohort, Spotlight puts such layers together by itself.
const givenBy = (
  key: string,
  gave: Step | null,
  apart: boolean,
): Answered | null =>
  gave === 'sessions give nothing'
    ? { status: 'failed', failure: SessionFailure.of('run-failed') }
    : gave === 'sessions break the rules'
      ? drafts([[1]], key)
      : gave === 'sessions give layers'
        ? drafts(apart ? [[1], [2]] : [[1, 2]], key)
        : null;

interface Ran {
  readonly said: readonly string[];
  // How often each stack was asked for again with success, and what a refusal was that is no clear answer.
  readonly accepted: Readonly<Record<Name, number>>;
  readonly unclear: readonly string[];
  readonly sessions: Readonly<Record<Name, number>>;
  readonly unasked: readonly string[];
  // The sessions that were to mend layers from a session a person asked for.
  readonly ledOn: readonly string[];
  // After each step: how many people were heard, all sessions, whether a stack is still held, whether a session that a
  // person asked for gave layers, whether a stack is ready with layers from a session of Spotlight's own, whether the
  // stack of a later run or the one that Spotlight drafts had to wait for the session of a person, and the stacks of
  // later runs that changed something else.
  readonly after: readonly {
    readonly heard: number;
    readonly sessions: number;
    readonly held: boolean;
    readonly gaveLayers: boolean;
    readonly ownReady: boolean;
    readonly waited: boolean;
    readonly others: string;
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
  { begins, steps, held, drafting, later }: History,
  hears = true,
): Promise<Ran> => {
  let now = Date.UTC(2026, 11, 16, 10);
  const clock = { now: () => new Date(now), sleep: async () => undefined };
  const stacks = stacksInMemory();
  const sessions = new Map<string, Step | null>();
  const asked = { first: 0, second: 0, third: 0, later: 0 };
  const accepted = { first: 0, second: 0, third: 0, later: 0 };
  const unclear: string[] = [];
  const but = held?.but ?? drafting?.but ?? later?.but;
  const unasked: string[] = [];
  const ledOn: string[] = [];
  const nameOf = ({ id: { value } }: Pick<ChangeStack, 'id'>): Name =>
    value === 'first' || value === 'second' || value === 'third'
      ? value
      : 'later';
  // The first stack failed after its own sessions, so all that it has from then on are of a person.
  const fromPerson = (by: string | null): boolean =>
    by?.startsWith('first') === true;

  const generator: ChangeStackGeneratorPort = {
    generate: async ({ round }) => {
      const key = `${round.stackId.value} ${round.redrafting ? 'mends' : 'drafts'} ${round.attempt}`;
      const gave = sessions.get(key);

      if (gave === undefined) {
        const name = nameOf({ id: round.stackId });

        sessions.set(key, null);
        asked[name] += 1;

        const mended = stacks.all().find(({ id }) => id.equals(round.stackId));

        if (
          round.redrafting &&
          begins === 'failed' &&
          mended &&
          fromPerson(drafterOf(mended))
        ) {
          ledOn.push(`${key}, with the layers of ${drafterOf(mended)}`);
        }

        // What it may ask for by itself, and one for each time a person asked.
        if (drafting || later) {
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

      return (
        givenBy(
          key,
          gave ?? null,
          but === 'they do not fit' ||
            (but === 'only its own fit' && !key.startsWith('second')),
        ) ?? SESSION_WAITING
      );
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

  // The sessions that the stacks had when they failed.
  const before = new Set<string>();

  for (const name of begins === 'new' || later ? NAMES.slice(0, 1) : order) {
    const isHeld = name === 'third' || (held && name === 'second');
    const isOwn = drafting && name === 'second';
    const begun = begunStack(name, clock.now(), [], {
      request: but && CheckRequest.of('npm test', null),
      bound:
        name === 'second' &&
        (but === 'they do not fit' || but === 'only its own fit'),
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
      before.add(`${name} drafts ${number}`);
    }
    now += 1;
  }
  await looks();

  // How often a run changed something else, and the stacks of the runs since the first time.
  let turn = 0;
  const others: string[] = [];
  const runs = async (): Promise<void> => {
    const id = `run ${stacks.all().length + 1}`;

    await stacks.repository.add(
      begunStack(id, clock.now(), stacks.all(), {
        request: but && CheckRequest.of('npm test', null),
        turn,
      }),
    );
    if (turn > 0) {
      others.push(id);
    }
    await holding.settled(TASK);
  };

  const said: string[] = [];
  const outcomes: Ran['after'][number][] = [];

  const stateOf = (id: string): string => {
    const stack = stacks.all().find((each) => each.id.value === id);
    const costs = [...sessions].filter(
      ([key]) => key.startsWith(`${id} `) && !before.has(key),
    );

    return `${stack?.state ?? 'none'}, ${costs.length}`;
  };

  const isDrafted = (id: string): boolean =>
    [...sessions].some(
      ([key, gave]) => key.startsWith(`${id} `) && gave === null,
    );
  let waited = false;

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
      case 'the next run changes something else':
        turn += 1;
        await runs();
        break;
      case 'the next run changes nothing':
        await runs();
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
    waited ||=
      Boolean(later ?? drafting) &&
      isDrafted('first') &&
      stacks
        .all()
        .some(
          (each) =>
            nameOf(each) === (later ? 'later' : 'second') &&
            !others.includes(each.id.value) &&
            each.state === 'generating' &&
            !each.held &&
            !isDrafted(each.id.value),
        );
    said.push(
      `${step}${told(answers)}: ${(later
        ? stacks.all().map((each) => stateOf(each.id.value))
        : named.map(stateOf)
      ).join('; ')}`,
    );
    outcomes.push({
      heard: accepted.first + accepted.second,
      sessions: asked.first + asked.second + asked.third + asked.later,
      held: stacks.all().some((each) => each.held),
      gaveLayers: [...sessions].some(
        ([key, gave]) => fromPerson(key) && gave === 'sessions give layers',
      ),
      ownReady: stacks.all().some((each) => {
        const by = drafterOf(each);

        return by !== null && !each.redrafting && !fromPerson(by);
      }),
      waited,
      others: others.map(stateOf).join('; '),
    });
  }

  return {
    said,
    accepted,
    unclear,
    sessions: asked,
    unasked,
    ledOn,
    after: outcomes,
  };
};

oracleProperty<History, { readonly said: readonly string[] | null }>({
  id: 'change-review-generated-again',
  law: {
    statement:
      'Each time a person generates a failed change stack again costs one session at most. A stack never costs more than four sessions that Spotlight asks for by itself and one for each time a person was heard. A person is heard only when the stack failed: while it generates and once it is ready they are refused, and of two at once one is heard. A session that gives nothing or breaks the rules ends it, and a lost server never costs another session: after the fourth lost server the stack fails. The new session has a number that was never used, so its layers count. When another stack of the change is ready, its layers are taken and there is no session. When another one is being drafted, the stack waits for that one for half an hour, takes its layers, and still has its own session when the other gives nothing. Layers from a session a person asked for lead to no further sessions by themselves, in no stack that takes them, through however many of them, also not in those of later runs while the change stays the same: they are not mended, and they release no held stack. Once a run changes something else, its stack is drafted and mended as if nobody had asked. So over all the stacks of the change, with those that Spotlight drafts and mends by itself, there is never more than one session for each time a person was heard above what there would be without them, with two exceptions. The first needs at least two other stacks of the change: when the layers of the person do not fit their code, they can hide older layers that do, as a stack looks only at the newest ones, or let two stacks be drafted side by side, as none waits once layers are ready. The second is what waiting moves: when a stack of Spotlight waited for that session and it gave nothing, or only layers that break the rules for its code, its own sessions come later and may be other ones than without the wait, but never more than four to draft and four to mend it, which holds for the first exception as well. A held stack is never released because a person had another one generated, except through that wait: layers that Spotlight gets later than without it release the held stack then. It is released for the same reasons as without that, but stays held when Spotlight’s own layers would have released it and a person’s came instead, for as long as no stack has layers of Spotlight’s own.',
    authority:
      'The owner of the product: one paid session for each click, never more, and nothing starts by itself. That stacks of one change share a draft is the law of change-review-shared-drafts.',
    limits:
      'Two stacks of one change that failed, with every history of up to four steps, and one new stack that uses up its own four sessions or some of them. With a held stack, every history of up to three steps, and five failing sessions after each; whether a layer fails its check is the same for every draft, so it says nothing of a held stack that would have had better layers of its own. With a stack that Spotlight drafts by itself for the first, third or fourth time, alone or with a held one, every history of up to three steps and five failing sessions after them. With later runs, of the same change or another one, every history of up to four steps and five failing sessions after them. The number of sessions is compared without that exception but for two cases. With later runs, a server that is lost during the wait costs the stack that waits none of its own tries, so one session more is let through for each such server. After waiting for layers that do not fit, a stack may use all four of its own tries. A held stack may be released by a wait only when that was of no use to the stack that waited and Spotlight’s own session gave layers after it. The first exception is not reached: only one stack besides that of the person has code that layers may not fit, and a held one takes all layers. One server at a time looks once a minute, and a lost one dies after it asked. Who may ask is in the specs of the handler, real transactions and the sessions of a harness are in the database tests, and a session that is silent for a day is in the spec of the stack.',
  },
  owns: [
    'src/contexts/change-review/application/commands/handlers/generate-change-stack-again.handler.ts#GenerateChangeStackAgainHandler.execute',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.generateAgain',
    'src/contexts/change-review/domain/value-objects/drafting-job.vo.ts#DraftingJob.again',
    'src/contexts/change-review/domain/value-objects/drafting-job.vo.ts#DraftingJob.takesFromPerson',
    'src/contexts/change-review/domain/services/held-stacks.ts#heldTwinsOf',
  ],
  histories: HISTORIES,
  label: ({ begins, steps, held, drafting, later }) =>
    `${begins}${later ? `, with later runs, ${later.but}` : ''}${drafting ? `, one is drafted, ${drafting.but}, held: ${drafting.third}` : ''}${held ? `, one held is ${held.than}, ${held.but}` : ''}; ${steps.join('; ')}`,
  // With a stack that is held or drafted by itself, the same code without the clicks says what Spotlight does by itself.
  model: (history) => ({
    said:
      history.held || history.drafting || history.later
        ? null
        : modelled(history),
  }),
  driver: noting(async (history, observe) => {
    const ran = await run(history);

    observe('said', ran.said);
    observe('unasked', ran.unasked);
    observe('unclear', ran.unclear);
    observe('led on', ran.ledOn);

    const alone =
      history.held || history.drafting || history.later
        ? await run(history, false)
        : ran;

    const misfits = history.drafting?.but === 'only its own fit';

    observe(
      'too many',
      alone !== ran
        ? ran.after.flatMap(({ heard, sessions, waited, gaveLayers }, at) => {
            // While a stack waits, a lost server costs it none of its own four tries, so it may have a session more.
            const moved =
              history.later && waited && !gaveLayers
                ? history.steps
                    .slice(0, at + 1)
                    .filter((step) => step.endsWith('server is lost')).length
                : 0;

            const without = (alone.after[at]?.sessions ?? 0) + moved;
            // It waited for layers that do not fit, and may still use all its own tries after them.
            const own =
              waited && misfits ? Math.max(without, OWN_SESSIONS) : without;

            return sessions > own + heard
              ? [`${ran.said[at]}, and ${alone.said[at]} without it`]
              : [];
          })
        : [],
    );
    observe(
      'held otherwise',
      ran.after.flatMap(({ held, gaveLayers, ownReady, waited }, at) => {
        const opened = history.steps
          .slice(0, at + 1)
          .includes('someone opens the third');
        // The layers of Spotlight's own session would have released it, and those a person paid for do not. Once
        // Spotlight has layers of its own after all, they release it whatever a person asked for.
        const staysHeld =
          Boolean(history.drafting) &&
          held &&
          gaveLayers &&
          !ownReady &&
          !opened;

        // After a wait that was of no use, its own sessions come later, and one that would have given nothing may give
        // layers by then.
        const releasedLater =
          waited && !held && ownReady && (!gaveLayers || misfits);

        return staysHeld || releasedLater || held === alone.after[at]?.held
          ? []
          : [ran.said[at]];
      }),
    );
    observe(
      'another change',
      ran.after.flatMap(({ others }, at) =>
        others === alone.after[at]?.others
          ? []
          : [`${ran.said[at]}, and ${alone.said[at]} without it`],
      ),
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
      'led on',
      'layers from a session a person asked for are never mended',
      seen(observations, 'led on'),
      [],
    ) ??
    differs(
      'another change',
      'the stacks of another change are drafted and mended as without a person',
      seen(observations, 'another change'),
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
      name: 'a later run that mends the layers of a click',
      law: 'layers from a session a person asked for are never mended',
      history: { enumerated: 1 },
      corrupt: saying('led on', ['run 2 mends 1']),
    },
    {
      name: 'a click that still counts for another change',
      law: 'the stacks of another change are drafted and mended as without a person',
      history: { enumerated: 1 },
      corrupt: saying('another change', ['ready, 1']),
    },
    {
      name: 'a click that does nothing',
      law: 'what each person is told, and the state and the sessions of each stack after each step',
      history: { enumerated: 1 },
      corrupt: saying('said', ['first again (heard): failed, 0; failed, 0']),
    },
  ],
});
