// Histories of stacks of one change that share a draft, run with the rule and as it was before, and what must hold for each.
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
  type OraclePropertyOptions,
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
type Outcome = `${Session['gives']} in ${number}`;

const sessionOf = (outcome: Outcome): Session => ({
  gives: outcome.startsWith('layers') ? 'layers' : 'nothing',
  minutes: Number(outcome.split(' in ')[1]),
});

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
  // How long after that first draft someone opens a stack that follows it, made before the layer fails.
  readonly follower?: number;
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

// Six long sessions fail and the seventh gives the layers. If its later tries did not wait for the session under way,
// the first stack would use up its last one just before the layers are there.
const SIX_FAIL_FIRST: History = {
  opened: [0, 45.75],
  sessions: [
    ...Array.from({ length: 6 }, () => 'nothing in 40' as const),
    'layers in 10',
  ],
  mending: null,
};

// One draft fails while a longer one still goes on, and the next ones fail fast: the stack that failed must not use up
// its tries before the layers of the other are there.
const FAILS_WHILE_ANOTHER_DRAFTS: readonly History[] = [
  {
    opened: [0, 0],
    sessions: ['nothing in 40', 'layers in 40', 'nothing in 5'],
    mending: null,
  },
  {
    opened: [0, 0],
    sessions: ['nothing in 60', 'layers in 60', 'nothing in 10'],
    mending: null,
  },
  {
    opened: [0, 0, 0],
    sessions: [
      'nothing in 70',
      'nothing in 70',
      'layers in 70',
      'nothing in 5',
    ],
    mending: null,
  },
];

// The first draft comes later than before, and so does its mending, so another stack finds no layers when it looks.
const MENDED_LATER: History = {
  opened: [0, 56.5, 0],
  sessions: ['nothing in 29', 'layers in 10', 'nothing in 5', 'nothing in 29'],
  mending: 'nothing in 5',
};

// A stack whose draft failed must not ask again in the pause between two sessions that mend the other one.
const PAUSES_WHILE_MENDED: History = {
  opened: [0, 0],
  sessions: [
    'nothing in 40',
    'nothing in 200',
    'layers in 10',
    'nothing in 10',
    'nothing in 1',
    'nothing in 200',
  ],
  mending: 'nothing in 29',
};

// People open more stacks while the good draft is still being made, later than it would have been before.
const OPENED_WHILE_DRAFTED: readonly History[] = [
  [0, 0, 73],
  [0, 0, 121, 121],
  [0, 0, 121, 121, 121],
].map((opened) => ({
  opened,
  sessions:
    opened.length === 3
      ? ['nothing in 70', 'nothing in 20', 'layers in 40', 'nothing in 29']
      : ['nothing in 120', 'nothing in 20', 'layers in 100', 'nothing in 5'],
  mending: null,
}));

// Someone opens a stack in the pause between two sessions that mend another one. It was never drafted, so it does not wait.
const OPENED_WHILE_MENDED: History = {
  opened: [0, 0, 31.25],
  sessions: ['nothing in 30', 'layers in 1', 'nothing in 10'],
  mending: 'nothing in 1',
};

// Someone opens a stack that follows the drafted one while that is mended, and while a third may still be drafted.
const FOLLOWERS = [
  [0, 0],
  [0, 5.75],
  [0, 5.75, 15.75],
].flatMap((opened) =>
  (['layers in 10', 'layers in 40'] as const).flatMap((drafted) =>
    (['layers in 40', 'nothing in 10', 'nothing in 40'] as const).flatMap(
      (mending) =>
        [0, 5.25, 35.25].map((follower): History => ({
          opened,
          sessions: ['nothing in 40', drafted],
          mending,
          follower,
        })),
    ),
  ),
);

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
const drawnOf =
  (all: readonly Outcome[]) =>
  (_: unknown, at: number): History => {
    const outcomes = all.filter(
      (each) => at % 4 < 2 || sessionOf(each).minutes <= YOUNG,
    );
    const failures = outcomes.filter(
      (each) => sessionOf(each).gives === 'nothing',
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
  };

const drawn = [
  ...Array.from({ length: 400 }, drawnOf(OUTCOMES)),
  // From a session that fails at once to one that goes on for much longer than another stack waits.
  ...Array.from(
    { length: 400 },
    drawnOf([
      'layers in 10',
      'layers in 29',
      'layers in 70',
      'nothing in 5',
      'nothing in 5',
      'nothing in 29',
      'nothing in 70',
      'nothing in 100',
    ]),
  ),
];

// What sessions give in every order, and the histories named above in which no stack is mended.
export const LISTED: readonly History[] = [
  ...[...PAIRS, ...TRIPLES].flatMap((opened) =>
    threeSessions.map((sessions) => ({ opened, sessions, mending: null })),
  ),
  SIX_FAIL_FIRST,
  ...FAILS_WHILE_ANOTHER_DRAFTS,
  ...OPENED_WHILE_DRAFTED,
];

// Stacks that are mended, and long histories that are drawn.
export const MENDED_OR_DRAWN: readonly History[] = [
  { opened: [0, 0], sessions: ['layers in 10'], mending: null },
  ...PAIRS.slice(0, 3).flatMap((opened) =>
    twoSessions.flatMap((sessions) =>
      (['layers in 10', 'layers in 40', 'nothing in 10'] as const).map(
        (mending) => ({ opened, sessions, mending }),
      ),
    ),
  ),
  MENDED_LATER,
  OPENED_WHILE_MENDED,
  PAUSES_WHILE_MENDED,
  ...FOLLOWERS,
  ...drawn,
];

const MINUTE = 60_000;

// It looks once a minute.
const LOOK = 1;

const A_DAY = 24 * 60;

// Long after the last try of the last stack.
const THE_END = 7 * A_DAY;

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
  // The stacks that follow one of the same change and still had no layers after they were opened.
  readonly leftWaiting: readonly string[];
  // Whether a session went on for longer than another stack waits for it.
  readonly ranLong: boolean;
  // How many stacks were opened while a session made a good draft.
  readonly openedMeanwhile: number;
  // How many stacks were opened while another one was mended, pauses included.
  readonly openedWhileMended: number;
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
  { opened: openedFirst, sessions, mending, follower }: History,
  Generating: typeof GenerateChangeStack,
): Promise<Ran> => {
  const begun = Date.UTC(2026, 11, 16, 10);
  let minute = 0;
  const clock = {
    now: () => new Date(begun + minute * MINUTE),
    sleep: async () => undefined,
  };
  const opened = [...openedFirst];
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
  const leftWaiting = new Set<string>();
  let mended: number | null = null;

  // A stack whose draft failed waits for as long as a session goes on, so that it does not use up its tries meanwhile.
  const waitOf = (attempt: number) => (attempt > 1 ? A_DAY : YOUNG);
  const isOnItsWay = (by: number, attempt: number) =>
    asked.some(
      (each) =>
        each.by !== by && !each.settled && minute - each.at < waitOf(attempt),
    ) ||
    stacks
      .all()
      .some(
        (each, at) =>
          at !== by &&
          each.state === 'ready' &&
          (!each.redrafting || attempt > 1),
      );
  const nextSession = (redrafting: boolean): Session => {
    const drafts = asked.filter((each) => !each.round.redrafting).length;
    const outcome = redrafting
      ? mending
      : itemAt(sessions, Math.min(drafts, sessions.length - 1));

    return sessionOf(outcome ?? 'nothing in 10');
  };
  const generator: ChangeStackGeneratorPort = {
    generate: async ({ round }) => {
      const { stackId, redrafting, attempt } = round;
      const key = `${stackId.value} ${redrafting ? 'mends' : 'drafts'} ${attempt}`;
      const session = asked.find((each) => each.key === key);

      if (!session) {
        const by = opened.findIndex((_, at) => idOf(at).equals(stackId));

        if (!redrafting && isOnItsWay(by, attempt)) {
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

    for (const each of stacks.all()) {
      if (each.previous !== null && each.state === 'generating' && !each.held) {
        leftWaiting.add(`${each.id.value} at ${minute}`);
      }
    }

    if (mending !== null && mended === null) {
      const drafted = stacks.all().findIndex(isReady);
      const stack = itemAt(stacks.all(), drafted);

      if (stack) {
        mended = drafted;

        if (follower !== undefined) {
          await stacks.repository.add(
            begunStack(
              idOf(opened.length).value,
              new Date(clock.now().getTime() + 1),
              stacks.all(),
            ),
          );
          opened.push(minute + follower);
        }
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
  const mends = asked.filter((each) => each.round.redrafting);
  // With the pause after it, when it is mended once more.
  const endOfMending = (session: Asked): number =>
    asked.find(
      (each) =>
        session.round.redrafting &&
        each.round.redrafting &&
        each.by === session.by &&
        each.round.attempt === session.round.attempt + 1,
    )?.at ?? endOf(session);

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
      // The time in which it may have waited for each session of another stack, with a look after each.
      const explained = asked
        .map((each) => ({
          ...each,
          until: round.attempt > 1 ? endOfMending(each) : endOf(each),
        }))
        .filter((each) => each.by !== by && each.at < at && each.until > since)
        .map((each) =>
          Math.min(
            Math.min(each.until, at) - Math.max(each.at, since),
            waitOf(round.attempt),
          ),
        )
        .reduce((sum, each) => sum + each + LOOK, 0);

      // One look more, when a stack it lets go first lets another go in turn.
      return at - since > explained + LOOK
        ? [`${key} waits ${at - since}, not ${explained}`]
        : [];
    }),
    leftWaiting: [...leftWaiting],
    openedMeanwhile: opened.filter((at) =>
      drafts.some(
        (each) =>
          each.session.gives === 'layers' && each.at < at && at < endOf(each),
      ),
    ).length,
    openedWhileMended: opened.filter(
      (at) =>
        mends.some((each) => each.at <= at) &&
        mends.some((each) => at < endOf(each)),
    ).length,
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

interface Expected {
  readonly others: number;
  readonly needless: readonly string[];
  readonly worse: readonly string[];
  readonly enough: number | null;
}

/** All of an oracle but its name, its law and what it owns. */
type Judged = Omit<
  OraclePropertyOptions<History, Expected>,
  'id' | 'law' | 'owns'
>;

/** What must hold for each of these histories. The first one needs no more than one draft. */
export const judgedOver = (histories: readonly History[]): Judged => ({
  histories,
  label: ({ opened, sessions, mending, follower }) =>
    `opened at ${opened.join(', ')}; ${sessions.join(', ')}; ${mending === null ? 'no layer fails' : `mended: ${mending}`}${follower === undefined ? '' : `; followed after ${follower}`}`,
  model: (history) => ({
    others: history.opened.length - 2,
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
    observe('needless', now.needless);
    observe('drafts', now.drafts);
    observe('drafts before', before.drafts);
    observe('ran long', now.ranLong);
    observe('opened meanwhile', now.openedMeanwhile);
    observe('opened while mended', now.openedWhileMended);
    observe('late', now.late);
    observe('left waiting', now.leftWaiting);
  }),
  check: (_history, observations, expected): Verdict => {
    const drafts = Number(said(observations, 'drafts'));
    const before = Number(said(observations, 'drafts before'));
    const ranLong = said(observations, 'ran long') === true;
    const drafting = ranLong
      ? Number(said(observations, 'opened meanwhile'))
      : 0;
    const mending = Number(said(observations, 'opened while mended'));
    const more = Math.min(expected.others, drafting + mending);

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
        'never more drafts than before, but for stacks opened meanwhile',
        drafts,
        Math.min(drafts, before + more),
      ) ??
      differs(
        'drafts',
        'one draft is enough for all',
        drafts,
        expected.enough ?? drafts,
      ) ??
      differs(
        'late',
        'none waits longer than the sessions of the others explain',
        said(observations, 'late'),
        [],
      ) ??
      differs(
        'left waiting',
        'one that follows a stack of the same change takes its layers at once',
        said(observations, 'left waiting'),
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
      law: 'never more drafts than before, but for stacks opened meanwhile',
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
      law: 'none waits longer than the sessions of the others explain',
      history: { enumerated: 0 },
      corrupt: saying('late', ['stack_2 drafts 1 waits 60, not 30']),
    },
    {
      name: 'one that waits for layers it could take',
      law: 'one that follows a stack of the same change takes its layers at once',
      history: { enumerated: 0 },
      corrupt: saying('left waiting', ['stack_3 at 80']),
    },
  ],
});
