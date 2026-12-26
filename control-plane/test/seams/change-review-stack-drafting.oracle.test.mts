// How a change stack gets its layers, as sessions draft it well, badly or not at all, and servers come and go.
//
//   nobody looked at it yet    // → no session is ordered
//   the draft breaks the rules    // → another session drafts it, four at the most
//   a slow server saves after another one took over    // → it changes nothing
//   a layer fails and no session mends it    // → the layers stay, and the wait for it ends once
import { setImmediate } from 'node:timers/promises';

import type {
  ChangeStackGeneratorPort,
  GeneratedChangeStack,
} from '@change-review/application/ports/change-stack-generator.port';
import type { DiffReaderPort } from '@change-review/application/ports/diff-reader.port';
import { SESSION_WAITING } from '@change-review/application/ports/session-waiting';
import type { SymbolIndexerPort } from '@change-review/application/ports/symbol-indexer.port';
import type { WorkPort } from '@change-review/application/ports/work.port';
import { GenerateChangeStack } from '@change-review/application/services/generate-change-stack.service';
import { HeldStacks } from '@change-review/application/services/held-stacks.service';
import { RedraftChangeStack } from '@change-review/application/services/redraft-change-stack.service';
import { WorkChangeStacks } from '@change-review/application/services/work-change-stacks.service';
import type { StackCheck } from '@change-review/domain/aggregates/stack-check.aggregate';
import type { StackCheckRepository } from '@change-review/domain/repositories/stack-check.repository';
import type { CodeReading } from '@change-review/domain/services/code-reading';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { CheckRequest } from '@change-review/domain/value-objects/check-request.vo';
import type { DraftingRound } from '@change-review/domain/value-objects/drafting-round.vo';
import { SessionFailure } from '@change-review/domain/value-objects/session-failure.vo';
import { StackCheckId } from '@change-review/domain/value-objects/stack-check-id.vo';
import type { DraftedCohort } from '@change-review/domain/value-objects/stack-cohort.vo';
import { LayerId } from '@change-review/domain/value-objects/stack-ids';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { JOB_LEASE_MS } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { begunStack, SILENT, stacksInMemory } from './change-stacks-in-memory';
import { noting, saying, seen } from './histories';

const SETTLINGS = [
  'the session drafts it',
  'the session breaks the rules',
  'the session fails',
  'no harness runs the session',
] as const;

type Settling = (typeof SETTLINGS)[number];

const STEPS = [
  'someone looks at it',
  'a server works',
  'a server starts, and is slow',
  'the slow server is done',
  'half an hour passes',
  ...SETTLINGS,
  'a layer fails',
  'the same change is stacked again, and looked at',
] as const;

type Step = (typeof STEPS)[number];

const STARTS = {
  held: [],
  'looked at': ['someone looks at it'],
  'being drafted': ['someone looks at it', 'a server works'],
  'failed twice': [
    'someone looks at it',
    'a server works',
    'the session fails',
    'a server works',
    'a server works',
    'the session breaks the rules',
    'a server works',
  ],
  'on its last session': [
    'someone looks at it',
    'a server works',
    'the session fails',
    'a server works',
    'a server works',
    'the session breaks the rules',
    'a server works',
    'a server works',
    'the session fails',
    'a server works',
    'a server works',
  ],
  ready: [
    'someone looks at it',
    'a server works',
    'the session drafts it',
    'a server works',
  ],
  'being mended': [
    'someone looks at it',
    'a server works',
    'the session drafts it',
    'a server works',
    'a layer fails',
    'a server works',
  ],
} as const satisfies Readonly<Record<string, readonly Step[]>>;

type Start = keyof typeof STARTS;

const ALL_STARTS = [
  'held',
  'looked at',
  'being drafted',
  'failed twice',
  'on its last session',
  'ready',
  'being mended',
] as const satisfies readonly Start[];

const MOST_SESSIONS = 4;

type Phase = 'held' | 'drafting' | 'ready' | 'mending' | 'failed';

type Failure = 'not-generated' | 'broke-rules';

// Where the stack stands by the rule. sessions: how many were ordered to draft it, or to mend it since a layer failed.
interface Stood {
  readonly phase: Phase;
  readonly sessions: number;
  readonly session: 'none' | 'open' | Settling;
  // A server that is slow holds the stack, for half an hour at most. saw: what it found of the session when it started.
  readonly slow: {
    readonly holds: 'yes' | 'too long' | 'no more';
    readonly saw: 'open' | Settling;
  } | null;
  readonly ordered: number;
  // What the last draft broke, for the next session to be told, and what each session was told.
  readonly broke: readonly string[];
  readonly briefed: readonly (readonly string[])[];
  readonly layers: 'none' | 'drafted' | 'mended';
  readonly failure: Failure | null;
  readonly told: {
    readonly completed: number;
    readonly mended: number;
    readonly ended: number;
  };
  // Another stack of the same change.
  readonly twin: 'none' | 'waits' | 'ready';
}

const HELD: Stood = {
  phase: 'held',
  sessions: 0,
  session: 'none',
  slow: null,
  ordered: 0,
  broke: [],
  briefed: [],
  layers: 'none',
  failure: null,
  told: { completed: 0, mended: 0, ended: 0 },
  twin: 'none',
};

const isWorkedOn = ({ phase }: Stood): boolean =>
  phase === 'drafting' || phase === 'mending';

// A stack without a draft fails. One that has layers keeps them, and says that nothing mends them.
const givenUp = (now: Stood, failure: Failure): Stood =>
  now.phase === 'mending'
    ? {
        ...now,
        phase: 'ready',
        session: 'none',
        broke: [],
        told: { ...now.told, ended: now.told.ended + 1 },
      }
    : { ...now, phase: 'failed', session: 'none', failure };

const ordering = (now: Stood): Stood => ({
  ...now,
  session: 'open',
  sessions: now.sessions + 1,
  ordered: now.ordered + 1,
  briefed: [...now.briefed, now.broke],
});

const taken = (now: Stood, found: 'open' | Settling): Stood => {
  switch (found) {
    case 'open':
      return now;
    case 'the session drafts it':
      return now.phase === 'mending'
        ? {
            ...now,
            phase: 'ready',
            session: 'none',
            broke: [],
            layers: 'mended',
            told: { ...now.told, mended: now.told.mended + 1 },
          }
        : {
            ...now,
            phase: 'ready',
            session: 'none',
            broke: [],
            layers: 'drafted',
            told: { ...now.told, completed: now.told.completed + 1 },
          };
    case 'no harness runs the session':
      return givenUp(now, 'not-generated');
    case 'the session breaks the rules':
    case 'the session fails':
      return now.sessions < MOST_SESSIONS
        ? {
            ...now,
            session: 'none',
            broke:
              found === 'the session breaks the rules'
                ? [
                    'leaves h1 out',
                    // A layer that failed is mended, never joined with another.
                    ...(now.phase === 'mending'
                      ? ['joins layers, leaving 1 where there were 2']
                      : []),
                  ]
                : now.broke,
          }
        : givenUp(
            now,
            found === 'the session fails' ? 'not-generated' : 'broke-rules',
          );
  }
};

const worked = (now: Stood): Stood => {
  if (!isWorkedOn(now) || now.slow?.holds === 'yes') {
    return now;
  }
  // The server before did not come back in time, so its session counts as lost.
  if (now.slow?.holds === 'too long') {
    const lost: Stood = { ...now, slow: { ...now.slow, holds: 'no more' } };

    return now.sessions < MOST_SESSIONS
      ? ordering(lost)
      : givenUp(lost, 'not-generated');
  }

  return now.session === 'none' ? ordering(now) : taken(now, now.session);
};

const after = (now: Stood, step: Step): Stood | null => {
  switch (step) {
    case 'someone looks at it':
      return now.phase === 'held' ? { ...now, phase: 'drafting' } : null;
    case 'a server works':
      return {
        ...worked(now),
        twin: now.twin === 'none' ? 'none' : 'ready',
      };
    case 'a server starts, and is slow': {
      if (!isWorkedOn(now) || now.slow) {
        return null;
      }

      const begun = now.session === 'none' ? ordering(now) : now;

      return begun.session === 'none'
        ? null
        : {
            ...begun,
            slow: { holds: 'yes', saw: begun.session },
            twin: now.twin === 'none' ? 'none' : 'ready',
          };
    }
    case 'the slow server is done':
      return (
        now.slow &&
        (now.slow.holds === 'no more'
          ? { ...now, slow: null }
          : { ...taken(now, now.slow.saw), slow: null })
      );
    case 'half an hour passes':
      return now.slow?.holds === 'yes'
        ? { ...now, slow: { ...now.slow, holds: 'too long' } }
        : null;
    case 'a layer fails':
      return now.phase === 'ready' && now.told.mended + now.told.ended === 0
        ? { ...now, phase: 'mending', sessions: 0 }
        : null;
    case 'the same change is stacked again, and looked at':
      return now.phase === 'ready' && now.twin === 'none'
        ? { ...now, twin: 'waits' }
        : null;
    case 'the session drafts it':
    case 'the session breaks the rules':
    case 'the session fails':
    case 'no harness runs the session':
      return now.session === 'open' ? { ...now, session: step } : null;
  }
};

interface History {
  readonly start: Start;
  readonly steps: readonly Step[];
}

const stoodAfter = ({ start, steps }: History): Stood =>
  [...STARTS[start], ...steps].reduce<Stood>(
    (now, step) => after(now, step) ?? now,
    HELD,
  );

const MOST_STEPS = 5;

const histories = ALL_STARTS.flatMap((start) => {
  const from = (now: Stood, steps: readonly Step[]): readonly History[] => [
    { start, steps },
    ...(steps.length === MOST_STEPS
      ? []
      : STEPS.flatMap((step) => {
          const next = after(now, step);

          return next ? from(next, [...steps, step]) : [];
        })),
  ];

  return from(stoodAfter({ start, steps: [] }), []);
});

const FIVE_MINUTES = 5 * 60_000;

// Two layers with one hunk in each.
const draftOf = (title: string): readonly DraftedCohort[] => [
  {
    kind: 'change',
    title: 'Sign messages',
    intent: 'Sign messages as their member',
    layers: ['a.ts', 'b.ts'].map((path, at) => ({
      title: `${title} ${at + 1}`,
      summary: 'Signs them',
      dependsOn: [],
      hunks: [{ hunk: `h${at + 1}` }],
      notes: [{ path, note: 'Why it changes' }],
      questions: [],
    })),
  },
];

const FOUND: Readonly<
  Record<Settling, (redrafting: boolean) => GeneratedChangeStack>
> = {
  'the session drafts it': (redrafting) => ({
    status: 'drafted',
    cohorts: draftOf(redrafting ? 'mended' : 'drafted'),
    usage: null,
  }),
  // It leaves out the change of one file.
  'the session breaks the rules': () => ({
    status: 'drafted',
    cohorts: draftOf('broken').map((each) => ({
      ...each,
      layers: each.layers.slice(1),
    })),
    usage: null,
  }),
  'the session fails': () => ({
    status: 'failed',
    failure: SessionFailure.of('run-failed'),
  }),
  'no harness runs the session': () => ({
    status: 'failed',
    failure: SessionFailure.of('no-harness'),
  }),
};

const isSettling = (step: Step): step is Settling => step in FOUND;

const FIRST = ChangeStackId.of('stack_1');

oracleProperty({
  id: 'change-review-stack-drafting',
  law: {
    statement:
      'A change stack is drafted once someone looks at it, by at most four sessions one after another, each ordered once and told what the last draft broke. The first draft that keeps the rules gives it its layers, and that is told once. Without one it fails, at once when no harness can run a session. A layer that fails gets the stack drafted again in the same way; when nothing mends it, the layers stay and that is told once. A server that does not come back within half an hour is taken over by another with a session of its own, and what it brings later changes nothing. Another stack of the same change takes the layers and needs no session.',
    authority:
      "work-change-stacks.service.spec.ts and change-stack.aggregate.spec.ts: 'drafts again' in a new round, 'broke-rules' and 'not-generated' once the attempts run out, and the layers of a stack stay when its redraft fails. pending-job.vo.ts holds the four attempts and the half hour. That late servers change nothing is the promise of the version of a stack.",
    limits:
      'One stack of two layers and a second one of the same change, with one slow server at a time, up to five steps from each of seven starts, always five minutes apart; every read builds the stack from its rows. When a job is woken early, waits for a day or loses its database is in job-loop.spec.ts and pending-job.vo.spec.ts. What a check runs and when it asks for a redraft is in change-review-stack-checks. That a session which did draft the stack is lost with the server that read it, and another is paid for, is how it works today.',
  },
  owns: [
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.leaseJob',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.scheduleRetry',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.settleUndrafted',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.retryForBrokenRules',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.requestRedraft',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.redrafted',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.stopRedrafting',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.reusedFrom',
    'src/contexts/change-review/application/services/work-change-stacks.service.ts#WorkChangeStacks.processDue',
  ],
  histories,
  label: ({ start, steps }) =>
    [`${start}:`, steps.join('; ') || 'nothing more'].join(' '),
  model: (history) => {
    const { phase, failure, layers, ordered, briefed, told, twin } =
      stoodAfter(history);

    return {
      stands: { phase, failure },
      layers: layers === 'none' ? [] : [`${layers} 1`, `${layers} 2`],
      ordered,
      briefed,
      told,
      twin,
    };
  },
  driver: noting(async ({ start, steps }, observe) => {
    let time = Date.UTC(2026, 11, 16, 10);
    const clock = { now: () => new Date(time), sleep: async () => undefined };
    const stacks = stacksInMemory();
    const sessions: { key: string; settled: Settling | null }[] = [];
    const briefed: (readonly string[])[] = [];
    const slow = { starts: false, isDone: () => undefined as void };
    let slowServer: WorkChangeStacks | null = null;

    const keyOf = ({ stackId, redrafting, attempt }: DraftingRound) =>
      `${stackId.value} ${redrafting ? 'mends' : 'drafts'} ${attempt}`;
    const generator: ChangeStackGeneratorPort = {
      generate: async ({ round, problems }) => {
        const key = keyOf(round);
        const session = sessions.find((each) => each.key === key);

        if (!session) {
          sessions.push({ key, settled: null });
          briefed.push(problems.map((each) => each.message));
        }

        const found = session?.settled
          ? FOUND[session.settled](round.redrafting)
          : SESSION_WAITING;

        if (slow.starts) {
          slow.starts = false;
          await new Promise<void>((resolve) => {
            slow.isDone = resolve;
          });
        }

        return found;
      },
    };
    const checked = () =>
      partial<StackCheck>({
        id: StackCheckId.first(FIRST),
        request: CheckRequest.of('npm test', null),
        outcome: {
          status: 'checked',
          skip: null,
          whole: null,
          checkedAt: clock.now(),
          layers: [
            {
              step: LayerId.of('c1.l1'),
              passed: false,
              output: 'It fails.',
              durationMs: 1,
            },
          ],
        },
      });
    const checks = partial<StackCheckRepository>({
      find: async (id) =>
        id.equals(StackCheckId.first(FIRST)) ? checked() : null,
    });
    const aServer = () =>
      new WorkChangeStacks(
        stacks.repository,
        checks,
        { inTransaction: (work) => work() },
        new GenerateChangeStack(
          stacks.repository,
          generator,
          partial<DiffReaderPort>({}),
          partial<CodeReading>({}),
          partial<SymbolIndexerPort>({}),
          { stackingFor: (_, work) => work() },
          { generate: () => 'unused' },
          clock,
          SILENT,
        ),
        new RedraftChangeStack(stacks.repository, generator, clock, SILENT),
        clock,
        SILENT,
        { report: () => undefined },
        telemetryInMemory(),
      );
    const server = aServer();
    const held = new HeldStacks(stacks.repository, partial<WorkPort>({}));
    const shown = async (id: ChangeStackId) => {
      const stack = await stacks.repository.find(id);

      if (!stack) {
        throw new Error(`no ${id.value}`);
      }
      return stack;
    };

    await stacks.repository.add(begunStack(FIRST.value, clock.now()));

    for (const step of [...STARTS[start], ...steps]) {
      time += FIVE_MINUTES;

      if (isSettling(step)) {
        const latest = sessions.reduce<(typeof sessions)[number] | null>(
          (_, each) => each,
          null,
        );

        if (latest) {
          latest.settled = step;
        }
        continue;
      }

      switch (step) {
        case 'someone looks at it':
          await held.viewed([FIRST]);
          break;
        case 'a server works':
          await server.processDue();
          await server.idle();
          break;
        case 'a server starts, and is slow':
          slow.starts = true;
          slowServer = aServer();
          await slowServer.processDue();
          // Until it holds the stack and has done all else it found.
          await setImmediate();
          break;
        case 'the slow server is done':
          slow.isDone();
          await slowServer?.idle();
          break;
        case 'half an hour passes':
          time += JOB_LEASE_MS;
          break;
        case 'a layer fails':
          await stacks.repository.save((await shown(FIRST)).requestRedraft());
          break;
        case 'the same change is stacked again, and looked at': {
          const again = begunStack('stack_2', clock.now(), stacks.all());

          await stacks.repository.add(again);
          await held.viewed([again.id]);
        }
      }
    }

    const stack = await shown(FIRST);
    const twin = stacks.all().find((each) => !each.id.equals(FIRST));
    const told = (kind: string) =>
      stacks.events.filter(
        (each) =>
          each.kind === kind && JSON.stringify(each).includes(FIRST.value),
      ).length;

    observe('stands', {
      phase:
        stack.state === 'generating'
          ? stack.held
            ? 'held'
            : 'drafting'
          : stack.redrafting
            ? 'mending'
            : stack.state,
      failure: stack.failure,
    });
    observe(
      'layers',
      stack.cohorts.flatMap((each) => each.layers).map((each) => each.title),
    );
    observe('ordered', sessions.length);
    observe('briefed', briefed);
    observe('told', {
      completed: told('change-stack.completed'),
      mended: told('change-stack.redrafted'),
      ended: told('change-stack.redrafting-ended'),
    });
    observe(
      'twin',
      twin ? (twin.state === 'generating' ? 'waits' : twin.state) : 'none',
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'stands',
      'it stands where its sessions brought it',
      seen(observations, 'stands'),
      expected.stands,
    ) ??
    differs(
      'layers',
      'its layers are those of the draft it took',
      seen(observations, 'layers'),
      expected.layers,
    ) ??
    differs(
      'ordered',
      'no session more than the rule orders',
      seen(observations, 'ordered'),
      expected.ordered,
    ) ??
    differs(
      'briefed',
      'the next session is told what the last draft broke',
      seen(observations, 'briefed'),
      expected.briefed,
    ) ??
    differs(
      'told',
      'each turn is told once',
      seen(observations, 'told'),
      expected.told,
    ) ??
    differs(
      'twin',
      'the same change takes its layers',
      seen(observations, 'twin'),
      expected.twin,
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
      name: 'it is drafted unasked',
      law: 'it stands where its sessions brought it',
      history: { enumerated: 0 },
      corrupt: saying('stands', { phase: 'drafting', failure: null }),
    },
    {
      name: 'layers from nowhere',
      law: 'its layers are those of the draft it took',
      history: { enumerated: 0 },
      corrupt: saying('layers', ['drafted 1']),
    },
    {
      name: 'a session too many',
      law: 'no session more than the rule orders',
      history: { enumerated: 0 },
      corrupt: saying('ordered', 9),
    },
    {
      name: 'told of what nothing broke',
      law: 'the next session is told what the last draft broke',
      history: { enumerated: 0 },
      corrupt: saying('briefed', [['leaves h1 out']]),
    },
    {
      name: 'told twice',
      law: 'each turn is told once',
      history: { enumerated: 0 },
      corrupt: saying('told', { completed: 2, mended: 0, ended: 0 }),
    },
    {
      name: 'the same change fails',
      law: 'the same change takes its layers',
      history: { enumerated: 0 },
      corrupt: saying('twin', 'failed'),
    },
  ],
});
