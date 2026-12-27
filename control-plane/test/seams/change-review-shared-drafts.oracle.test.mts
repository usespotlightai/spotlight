// How stacks of one change share a draft, when people open several of them while a session still drafts one.
//
//   one is opened while another is drafted    // → it waits, and takes the layers
//   the session it waits for fails    // → it is drafted itself, before the other tries again
//   the session it waits for goes on for more than half an hour    // → it is drafted itself
//   two are opened at the same moment    // → one of them is drafted
//   a layer fails, and the drafted one is mended    // → the others wait for the mended layers, half an hour at most
import { setImmediate } from 'node:timers/promises';

import type { ChangeStackGeneratorPort } from '@change-review/application/ports/change-stack-generator.port';
import type { ChangeStackLocksPort } from '@change-review/application/ports/change-stack-locks.port';
import type { DiffReaderPort } from '@change-review/application/ports/diff-reader.port';
import { SESSION_WAITING } from '@change-review/application/ports/session-waiting';
import type { SymbolIndexerPort } from '@change-review/application/ports/symbol-indexer.port';
import type { WorkPort } from '@change-review/application/ports/work.port';
import { GenerateChangeStack } from '@change-review/application/services/generate-change-stack.service';
import { HeldStacks } from '@change-review/application/services/held-stacks.service';
import { RedraftChangeStack } from '@change-review/application/services/redraft-change-stack.service';
import { WakeSessionWaits } from '@change-review/application/services/wake-session-waits.service';
import { WorkChangeStacks } from '@change-review/application/services/work-change-stacks.service';
import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import type { StackCheck } from '@change-review/domain/aggregates/stack-check.aggregate';
import type { QuestionAnswerRepository } from '@change-review/domain/repositories/question-answer.repository';
import type { StackCheckRepository } from '@change-review/domain/repositories/stack-check.repository';
import type { CodeReading } from '@change-review/domain/services/code-reading';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { CheckRequest } from '@change-review/domain/value-objects/check-request.vo';
import type { DraftingRound } from '@change-review/domain/value-objects/drafting-round.vo';
import { SessionFailure } from '@change-review/domain/value-objects/session-failure.vo';
import type { DraftedCohort } from '@change-review/domain/value-objects/stack-cohort.vo';
import { LayerId } from '@change-review/domain/value-objects/stack-ids';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import {
  differs,
  type Observation,
  oracleProperty,
  pass,
  type Verdict,
} from '@tanstack/oracles';

import { begunStack, SILENT, stacksInMemory } from './change-stacks-in-memory';
import { noting, saying, seen } from './histories';

// What the sessions of one stack do, one after another; the last goes on for all that follow. Each takes some minutes.
interface Session {
  readonly gives: 'layers' | 'nothing';
  readonly minutes: number;
}

const SCRIPTS = {
  'drafts it': [{ gives: 'layers', minutes: 10 }],
  'drafts it after 40 minutes': [{ gives: 'layers', minutes: 40 }],
  'fails, then drafts it': [
    { gives: 'nothing', minutes: 10 },
    { gives: 'layers', minutes: 10 },
  ],
  'fails late, then drafts it': [
    { gives: 'nothing', minutes: 40 },
    { gives: 'layers', minutes: 10 },
  ],
  'always fails': [{ gives: 'nothing', minutes: 10 }],
} as const satisfies Readonly<Record<string, readonly Session[]>>;

type Script = keyof typeof SCRIPTS;

const ALL_SCRIPTS = [
  'drafts it',
  'drafts it after 40 minutes',
  'fails, then drafts it',
  'fails late, then drafts it',
  'always fails',
] as const satisfies readonly Script[];

const MENDINGS = {
  'mended in 10 minutes': { gives: 'layers', minutes: 10 },
  'mended after 40 minutes': { gives: 'layers', minutes: 40 },
  'never mended': { gives: 'nothing', minutes: 10 },
} as const satisfies Readonly<Record<string, Session>>;

type Mending = keyof typeof MENDINGS;

interface Opened {
  // The minute at which someone opens it.
  readonly at: number;
  readonly script: Script;
}

interface History {
  // The stacks of the change, from the oldest to the newest.
  readonly opened: readonly Opened[];
  // What becomes of the first stack that a session drafts, when one of its layers fails.
  readonly mending: Mending | null;
}

// The second is opened with the first, or up to long after it, and does not look at the same moments.
const SECONDS = [0, 5.75, 15.75, 25.25, 45.75] as const;

const pairsAt = (minutes: readonly number[]): readonly (readonly Opened[])[] =>
  ALL_SCRIPTS.flatMap((first) =>
    ALL_SCRIPTS.flatMap((second) =>
      minutes.flatMap((at): (readonly Opened[])[] => [
        [
          { at: 0, script: first },
          { at, script: second },
        ],
        ...(at === 0
          ? []
          : [
              [
                { at, script: second },
                { at: 0, script: first },
              ],
            ]),
      ]),
    ),
  );

const pairs = pairsAt(SECONDS);

const histories: readonly History[] = [
  ...pairs.map((opened) => ({ opened, mending: null })),
  ...pairs.flatMap((opened) =>
    (
      [
        'mended in 10 minutes',
        'mended after 40 minutes',
        'never mended',
      ] as const
    ).map((mending) => ({ opened, mending })),
  ),
  ...pairsAt([0, 15.75]).flatMap((opened) =>
    ALL_SCRIPTS.flatMap((script) =>
      [0, 20.25].map((at) => ({
        opened: [...opened, { at, script }],
        mending: null,
      })),
    ),
  ),
];

const MINUTE = 60_000;

const YOUNG = 30;

// It looks once a minute.
const LONGEST_WAIT = YOUNG + 1;

// Long after the last try of the last stack.
const THE_END = 600;

// How long a stack pauses after each failed draft: half a minute, a minute and two.
const PAUSES = [0.5, 1, 2] as const;

const idOf = (at: number) => ChangeStackId.of(`stack_${at + 1}`);

const LAYERS: readonly DraftedCohort[] = [
  {
    kind: 'change',
    title: 'Sign messages',
    intent: 'Sign messages as their member',
    layers: ['a.ts', 'b.ts'].map((path, at) => ({
      title: `Sign ${at + 1}`,
      summary: 'Signs them',
      dependsOn: [],
      hunks: [{ hunk: `h${at + 1}` }],
      notes: [{ path, note: 'Why it changes' }],
      questions: [],
    })),
  },
];

interface Asked {
  readonly key: string;
  readonly round: DraftingRound;
  readonly by: number;
  readonly at: number;
  readonly session: Session;
  settled: boolean;
}

interface Ran {
  readonly ends: readonly string[];
  // For each session asked for to draft a stack, how long that stack could have asked for it before.
  readonly waits: readonly number[];
  readonly drafts: number;
  // The drafts that were asked for although layers of the same change were there or on their way.
  readonly needless: readonly string[];
}

// As it was before stacks let another one be drafted first.
class NeverStepsBack extends GenerateChangeStack {
  override async steppedBack(): Promise<boolean> {
    return false;
  }
}

const oneAtATime = (): ChangeStackLocksPort => {
  let last: Promise<unknown> = Promise.resolve();

  return {
    stackingFor: (_, work) => {
      // By then every stack that is due was taken up, as by several servers at once.
      const mine = last.then(() => setImmediate()).then(work);
      last = mine.catch(() => undefined);

      return mine;
    },
  };
};

const run = async (
  { opened, mending }: History,
  Generating: typeof GenerateChangeStack,
): Promise<Ran> => {
  const begun = Date.UTC(2026, 11, 16, 10);
  let minute = 0;
  const clock = {
    now: () => new Date(begun + minute * MINUTE),
    sleep: async () => undefined,
  };
  const stacks = stacksInMemory();
  // What it reads is old when others save meanwhile.
  const repository: typeof stacks.repository = {
    ...stacks.repository,
    ofTask: async (taskId) => {
      const read = await stacks.repository.ofTask(taskId);
      await setImmediate();

      return read;
    },
  };
  const asked: Asked[] = [];
  const needless: string[] = [];
  let mended: number | null = null;

  const isOnItsWay = (by: number) =>
    asked.some(
      (each) => each.by !== by && !each.settled && minute - each.at < YOUNG,
    ) ||
    stacks
      .all()
      .some(
        (each, at) => at !== by && each.state === 'ready' && !each.redrafting,
      );
  const sessionOf = (by: number, attempt: number): Session => {
    const script: readonly Session[] =
      SCRIPTS[itemAt(opened, by)?.script ?? 'always fails'];

    return (
      itemAt(script, Math.min(attempt, script.length) - 1) ?? {
        gives: 'nothing',
        minutes: 1,
      }
    );
  };
  const generator: ChangeStackGeneratorPort = {
    generate: async ({ round }) => {
      const { stackId, redrafting, attempt } = round;
      const key = `${stackId.value} ${redrafting ? 'mends' : 'drafts'} ${attempt}`;
      const session = asked.find((each) => each.key === key);

      if (!session) {
        const by = opened.findIndex((_, at) => idOf(at).equals(stackId));

        if (!redrafting && isOnItsWay(by)) {
          needless.push(`${key} at ${minute}`);
        }
        asked.push({
          key,
          round,
          by,
          at: minute,
          session:
            redrafting && mending ? MENDINGS[mending] : sessionOf(by, attempt),
          settled: false,
        });
        return SESSION_WAITING;
      }
      if (!session.settled) {
        return SESSION_WAITING;
      }

      return session.session.gives === 'layers'
        ? { status: 'drafted', cohorts: LAYERS, usage: null }
        : { status: 'failed', failure: SessionFailure.of('run-failed') };
    },
  };
  const checks = partial<StackCheckRepository>({
    find: async (id) =>
      partial<StackCheck>({
        id,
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
      }),
  });
  const transaction = {
    inTransaction: <T,>(work: () => Promise<T>) => work(),
  };
  const server = new WorkChangeStacks(
    stacks.repository,
    checks,
    transaction,
    new Generating(
      repository,
      generator,
      partial<DiffReaderPort>({}),
      partial<CodeReading>({}),
      partial<SymbolIndexerPort>({}),
      oneAtATime(),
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
  const held = new HeldStacks(stacks.repository, partial<WorkPort>({}));
  const wakes = new WakeSessionWaits(
    {
      roundOf: ({ key }) => {
        const ran = asked.find((each) => each.key === key);

        return ran ? { of: 'drafting', round: ran.round } : null;
      },
    },
    stacks.repository,
    partial<QuestionAnswerRepository>({}),
    transaction,
    clock,
  );
  const isReady = (stack: ChangeStack) =>
    stack.state === 'ready' && !stack.redrafting;

  for (const [at] of opened.entries()) {
    await stacks.repository.add(
      begunStack(idOf(at).value, new Date(begun - MINUTE * (9 - at))),
    );
  }

  while (minute < THE_END) {
    for (const each of asked) {
      if (!each.settled && minute - each.at >= each.session.minutes) {
        each.settled = true;
        await wakes.settled({ purpose: 'drafting', key: each.key });
      }
    }
    await held.viewed(
      opened.flatMap((each, at) => (each.at === minute ? [idOf(at)] : [])),
    );
    await server.processDue();
    await server.idle();

    if (mending && mended === null) {
      const drafted = stacks.all().findIndex(isReady);
      const stack = itemAt(stacks.all(), drafted);

      if (stack) {
        mended = drafted;
        const found = await stacks.repository.find(stack.id);

        if (found) {
          await stacks.repository.save(found.requestRedraft());
          continue;
        }
      }
    }
    // The next moment at which anything happens.
    const next = [
      ...opened.map((each) => each.at),
      ...asked.flatMap((each) =>
        each.settled ? [] : [each.at + each.session.minutes],
      ),
      ...stacks
        .all()
        .flatMap(({ hasPendingJob, job }) =>
          hasPendingJob && job.nextAttemptAt
            ? [(job.nextAttemptAt.getTime() - begun) / MINUTE]
            : [],
        ),
    ].filter((at) => at > minute);

    if (next.length === 0) {
      break;
    }
    minute = Math.min(...next);
  }

  const drafts = asked.filter((each) => !each.round.redrafting);

  return {
    ends: stacks
      .all()
      .map((each) => (each.hasPendingJob ? 'still waits' : each.state)),
    waits: drafts.map(({ by, at, round }) => {
      const last = drafts.find(
        (each) => each.by === by && each.round.attempt === round.attempt - 1,
      );

      return last
        ? at - last.at - last.session.minutes - PAUSES[round.attempt - 2]
        : at - (itemAt(opened, by)?.at ?? 0);
    }),
    drafts: drafts.length,
    needless,
  };
};

// The first session that anyone asks for: of two at the same moment it may be either.
const oneDraftIsEnough = ({ opened, mending }: History): boolean =>
  mending === null &&
  opened
    .filter((each) => each.at === 0)
    .every((each) => each.script === 'drafts it');

// A stack stops waiting for a session that takes longer, so both may run. And of three, two that fail may go before the one that would have drafted it.
const mayCostOneMore = ({ opened }: History): boolean =>
  opened.length > 2 ||
  opened.some((each) =>
    SCRIPTS[each.script].some((session) => session.minutes > YOUNG),
  );

const said = (observations: readonly Observation[], checkpoint: string) =>
  seen(observations, checkpoint);

oracleProperty({
  id: 'change-review-shared-drafts',
  law: {
    statement:
      'Stacks of one change that people open share a draft: while a session that is less than half an hour old drafts one of them, or one has layers, no other asks for a session. When a draft fails, a stack after fewer tries goes first. So one good draft is enough for all of them. Compared with stacks that never let another be drafted first, there are never more drafts, or one more at the most when a session goes on for more than half an hour or three stacks are drafted and some drafts fail; no stack ends without the layers it would have had, and none waits for ever. A stack asks for its session no later than half an hour and one look after it could have, for each other stack that was opened, and as much again when a drafted one is mended.',
    authority:
      'The rule of the team: a person opening the page while the agent works must not pay for a second draft of the same change, and a silent session must not hold up another stack for longer than half an hour. What happened before is the same code with stacks that never step back.',
    limits:
      'Two or three stacks of one change in one task, opened in any order within 45 minutes, whose sessions draft or fail after 10 or 40 minutes; one server that takes up all that is due before any of it is decided, once a minute, with the lock of the task. Lost servers and sessions that are silent for a day are in change-review-stack-drafting, and the lock itself is in the database tests.',
  },
  owns: [
    'src/contexts/change-review/application/services/generate-change-stack.service.ts#GenerateChangeStack.steppedBack',
    'src/contexts/change-review/domain/services/held-stacks.ts#awaitsTwin',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.stepBack',
  ],
  histories,
  label: ({ opened, mending }) =>
    [
      ...opened.map(({ at, script }) => `at ${at} ${script}`),
      mending ?? 'no layer fails',
    ].join('; '),
  model: (history) => ({
    needless: [],
    enough: oneDraftIsEnough(history) ? 1 : null,
    more: mayCostOneMore(history) ? 1 : 0,
    longest:
      LONGEST_WAIT *
      (history.opened.length - 1 + (history.mending === null ? 0 : 1)),
  }),
  driver: noting(async (history, observe) => {
    const now = await run(history, GenerateChangeStack);
    const before = await run(history, NeverStepsBack);

    observe(
      'worse',
      now.ends.filter(
        (each, stack) =>
          each === 'still waits' ||
          (each !== 'ready' && before.ends[stack] === 'ready'),
      ),
    );
    observe('needless', now.needless);
    observe('drafts', now.drafts);
    observe('drafts before', before.drafts);
    observe('waited', Math.max(0, ...now.waits));
  }),
  check: (_history, observations, expected): Verdict => {
    const drafts = Number(said(observations, 'drafts'));
    const waited = Number(said(observations, 'waited'));
    const before = Number(said(observations, 'drafts before'));

    return (
      differs('error', 'no errors', said(observations, 'error'), null) ??
      differs(
        'needless',
        'no session is asked for while layers are there or on their way',
        said(observations, 'needless'),
        expected.needless,
      ) ??
      differs(
        'worse',
        'none waits for ever or ends without layers it had before',
        said(observations, 'worse'),
        [],
      ) ??
      differs(
        'drafts',
        'never more drafts than before',
        drafts,
        Math.min(drafts, before + expected.more),
      ) ??
      differs(
        'drafts',
        'one draft is enough for all',
        drafts,
        expected.enough ?? drafts,
      ) ??
      differs(
        'waited',
        'none waits longer than half an hour for each draft or mending of another',
        waited,
        Math.min(waited, expected.longest),
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'a session for layers that come anyway',
      law: 'no session is asked for while layers are there or on their way',
      history: { enumerated: 0 },
      corrupt: saying('needless', ['stack_2 drafts 1 at 0']),
    },
    {
      name: 'one that waits for ever',
      law: 'none waits for ever or ends without layers it had before',
      history: { enumerated: 0 },
      corrupt: saying('worse', ['still waits']),
    },
    {
      name: 'more drafts than before',
      law: 'never more drafts than before',
      history: { enumerated: 0 },
      corrupt: saying('drafts', 9),
    },
    {
      name: 'a second draft of the same change',
      law: 'one draft is enough for all',
      history: { enumerated: 0 },
      corrupt: saying('drafts', 2),
    },
    {
      name: 'a stack that waits for an hour',
      law: 'none waits longer than half an hour for each draft or mending of another',
      history: { enumerated: 0 },
      corrupt: saying('waited', 60),
    },
  ],
});
