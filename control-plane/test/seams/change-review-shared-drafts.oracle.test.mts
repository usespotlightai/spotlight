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
import { MAX_JOB_ATTEMPTS } from '@shared-kernel/domain/value-objects/pending-job.vo';
import {
  differs,
  type Observation,
  oracleProperty,
  pass,
  type Verdict,
} from '@tanstack/oracles';

import { begunStack, SILENT, stacksInMemory } from './change-stacks-in-memory';
import { noting, saying, seen } from './histories';

interface Session {
  readonly gives: 'layers' | 'nothing';
  readonly minutes: number;
}

// How long a stack lets a session draft another one.
const YOUNG = 30;

// All stacks show the same change, so what a session gives does not depend on the stack it was asked for.
const SESSIONS = {
  'layers in 10': { gives: 'layers', minutes: 10 },
  'layers in 40': { gives: 'layers', minutes: 40 },
  'nothing in 10': { gives: 'nothing', minutes: 10 },
  'nothing in 25': { gives: 'nothing', minutes: 25 },
  'nothing in 40': { gives: 'nothing', minutes: 40 },
} as const satisfies Readonly<Record<string, Session>>;

type Outcome = keyof typeof SESSIONS;

const OUTCOMES = [
  'layers in 10',
  'layers in 40',
  'nothing in 10',
  'nothing in 25',
  'nothing in 40',
] as const satisfies readonly Outcome[];

interface History {
  // The minute at which someone opens each stack of the change, from the oldest to the newest.
  readonly opened: readonly number[];
  // What the sessions that draft give, in the order they are asked for; the last goes on for all that follow.
  readonly sessions: readonly Outcome[];
  // What becomes of the first stack that a session drafts, when one of its layers fails.
  readonly mending: Outcome | null;
}

// The others are opened with the first, or up to long after it, and do not look at the same moments.
const PAIRS = [
  [0, 0],
  [0, 5.75],
  [0, 25.25],
  [45.75, 0],
  [15.75, 0],
] as const;

const TRIPLES = [
  [0, 0, 0],
  [0, 5.75, 15.75],
  [20.25, 0, 0],
  [0, 45.75, 25.25],
  [35.5, 15.75, 0],
] as const;

const threeSessions = OUTCOMES.flatMap((first) =>
  OUTCOMES.flatMap((second) =>
    OUTCOMES.map((third): readonly Outcome[] => [first, second, third]),
  ),
);

const twoSessions = OUTCOMES.flatMap((first) =>
  OUTCOMES.map((second): readonly Outcome[] => [first, second]),
);

// The first stack is on its last try when the second one gets the layers, and that try ends just before. Before, the
// second did not wait, so its layers were there in time for the first.
const FAILS_JUST_BEFORE: History = {
  opened: [0, 45.75],
  sessions: [
    ...Array.from({ length: 6 }, () => 'nothing in 40' as const),
    'layers in 10',
  ],
  mending: null,
};

// The same numbers in every run.
const drawing = (seed: number) => {
  let last = seed;

  return (below: number): number => {
    last = (Math.imul(last, 1_103_515_245) + 12_345) >>> 0;

    return Math.floor((last / 2 ** 32) * below);
  };
};

const draw = drawing(20_261_227);

const drawnFrom = (items: readonly Outcome[]): Outcome =>
  itemAt(items, draw(items.length)) ?? 'nothing in 10';

// Up to twelve sessions, most of which give nothing, so that stacks come to their last tries. In half of the histories no
// session is long.
const drawn = Array.from({ length: 400 }, (_, at): History => {
  const outcomes = OUTCOMES.filter(
    (each) => at % 4 < 2 || SESSIONS[each].minutes <= YOUNG,
  );
  const failures = outcomes.filter(
    (each) => SESSIONS[each].gives === 'nothing',
  );
  const others = Array.from({ length: at % 2 === 0 ? 1 : 2 }, () =>
    draw(5) === 0 ? 0 : draw(361) / 4,
  );
  const first = draw(others.length + 1);

  return {
    opened: [...others.slice(0, first), 0, ...others.slice(first)],
    sessions: Array.from({ length: 12 }, () =>
      drawnFrom(draw(4) === 0 ? outcomes : failures),
    ),
    mending: draw(4) === 0 ? drawnFrom(outcomes) : null,
  };
});

const histories: readonly History[] = [
  ...[...PAIRS, ...TRIPLES].flatMap((opened) =>
    threeSessions.map((sessions) => ({ opened, sessions, mending: null })),
  ),
  ...PAIRS.slice(0, 3).flatMap((opened) =>
    twoSessions.flatMap((sessions) =>
      (['layers in 10', 'layers in 40', 'nothing in 10'] as const).map(
        (mending) => ({ opened, sessions, mending }),
      ),
    ),
  ),
  FAILS_JUST_BEFORE,
  ...drawn,
];

const MINUTE = 60_000;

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

const endOf = (asked: Asked): number => asked.at + asked.session.minutes;

interface Ran {
  readonly ends: readonly string[];
  // The drafts that were asked for later than the sessions of the other stacks explain.
  readonly late: readonly string[];
  // Whether a session went on for longer than another stack waits for it.
  readonly ranLong: boolean;
  // How many sessions were asked for to draft each stack.
  readonly tries: readonly number[];
  readonly drafts: number;
  // The drafts that were asked for although layers of the same change were there or on their way.
  readonly needless: readonly string[];
}

// As it was before stacks let another one be drafted first.
class NeverStepsBack extends GenerateChangeStack {
  override async letTwinGoFirst(): Promise<boolean> {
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
  { opened, sessions, mending }: History,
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
  const nextSession = (redrafting: boolean): Session => {
    const drafts = asked.filter((each) => !each.round.redrafting).length;
    const outcome = redrafting
      ? mending
      : itemAt(sessions, Math.min(drafts, sessions.length - 1));

    return SESSIONS[outcome ?? 'nothing in 10'];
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
          session: nextSession(redrafting),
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
      opened.flatMap((each, at) => (each === minute ? [idOf(at)] : [])),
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
      ...opened,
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
    late: drafts.flatMap(({ key, by, at, round }) => {
      const last = drafts.find(
        (each) => each.by === by && each.round.attempt === round.attempt - 1,
      );
      const since = last
        ? endOf(last) + (itemAt(PAUSES, round.attempt - 2) ?? 0)
        : (itemAt(opened, by) ?? 0);
      const others = asked.filter(
        (each) => each.by !== by && each.at < at && endOf(each) > since,
      );

      // One look more, when a stack it lets go first lets another go in turn.
      return at - since > LONGEST_WAIT * others.length + 1
        ? [`${key} waits ${at - since} for ${others.length}`]
        : [];
    }),
    ranLong: asked.some((each) => each.session.minutes > YOUNG),
    tries: opened.map(
      (_, stack) => drafts.filter((each) => each.by === stack).length,
    ),
    drafts: drafts.length,
    needless,
  };
};

const oneDraftIsEnough = ({ sessions, mending }: History): boolean =>
  mending === null && itemAt(sessions, 0) === 'layers in 10';

const said = (observations: readonly Observation[], checkpoint: string) =>
  seen(observations, checkpoint);

oracleProperty({
  id: 'change-review-shared-drafts',
  law: {
    statement:
      'Stacks of one change that people open share a draft: while a session that is less than half an hour old drafts one of them, or one has layers, no other asks for a session. When a draft fails, a stack after fewer tries goes first. So one good draft is enough for all of them. Compared with stacks that never let another be drafted first, there are never more drafts, but for one more at the most when a session goes on for more than half an hour, and, when a drafted stack is mended, one more for each stack that would have ended without layers and now has tries left. Whenever a stack would have had layers, one has them. A stack ends without the layers it would have had only after four sessions of its own that gave nothing, and none waits for ever. A stack asks for its session no later than half an hour and a look after it could have, for each session of another stack that starts before its own, and one look more.',
    authority:
      'The rule of the team: a person opening the page while the agent works must not pay for a second draft of the same change, and a silent session must not hold up another stack for longer than half an hour. What happened before is the same code with stacks that never step back.',
    limits:
      'Two or three stacks of one change in one task, opened in any order within 45 minutes, whose sessions draft or fail after 10 to 40 minutes, the same whichever stack they are asked for; one server that takes up all that is due before any of it is decided, once a minute, with the lock of the task. Lost servers and sessions that are silent for a day are in change-review-stack-drafting, and the lock itself is in the database tests.',
  },
  owns: [
    'src/contexts/change-review/application/services/generate-change-stack.service.ts#GenerateChangeStack.letTwinGoFirst',
    'src/contexts/change-review/domain/services/held-stacks.ts#awaitsTwin',
    'src/contexts/change-review/domain/aggregates/change-stack.aggregate.ts#ChangeStack.stepBack',
  ],
  histories,
  label: ({ opened, sessions, mending }) =>
    `opened at ${opened.join(', ')}; ${sessions.join(', ')}; ${mending === null ? 'no layer fails' : `mended: ${mending}`}`,
  model: (history) => ({
    mended: history.mending !== null,
    needless: [],
    worse: [],
    enough: oneDraftIsEnough(history) ? 1 : null,
  }),
  driver: noting(async (history, observe) => {
    const now = await run(history, GenerateChangeStack);
    const before = await run(history, NeverStepsBack);

    observe(
      'worse',
      now.ends.filter(
        (each, stack) =>
          each === 'still waits' ||
          (each !== 'ready' &&
            before.ends[stack] === 'ready' &&
            (now.tries[stack] !== MAX_JOB_ATTEMPTS ||
              !now.ends.includes('ready'))),
      ),
    );
    observe(
      'failed before',
      before.ends.filter((each) => each === 'failed').length,
    );
    observe('needless', now.needless);
    observe('drafts', now.drafts);
    observe('drafts before', before.drafts);
    observe('ran long', now.ranLong);
    observe('late', now.late);
  }),
  check: (_history, observations, expected): Verdict => {
    const drafts = Number(said(observations, 'drafts'));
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
        'none waits for ever, or ends without layers it had before while it has a try left',
        said(observations, 'worse'),
        expected.worse,
      ) ??
      differs(
        'drafts',
        'never more drafts than before, but for a long session or a mending',
        drafts,
        Math.min(
          drafts,
          before +
            (said(observations, 'ran long') === true ? 1 : 0) +
            (expected.mended ? Number(said(observations, 'failed before')) : 0),
        ),
      ) ??
      differs(
        'drafts',
        'one draft is enough for all',
        drafts,
        expected.enough ?? drafts,
      ) ??
      differs(
        'late',
        'none waits longer than half an hour for each session of another',
        said(observations, 'late'),
        [],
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
      law: 'none waits for ever, or ends without layers it had before while it has a try left',
      history: { enumerated: 0 },
      corrupt: saying('worse', ['still waits']),
    },
    {
      name: 'more drafts than before',
      law: 'never more drafts than before, but for a long session or a mending',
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
      law: 'none waits longer than half an hour for each session of another',
      history: { enumerated: 0 },
      corrupt: saying('late', ['stack_2 drafts 1 waits 60 for 1']),
    },
  ],
});
