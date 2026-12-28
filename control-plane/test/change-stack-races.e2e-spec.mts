// Change stacks of many tasks on two control planes over one database. While people write, look and push, one of the
// servers stops now and then, sessions submit bad drafts, and events come twice.
//
//   a person opens the page while a server restarts   // → the draft that was ordered is not ordered again
import { randomUUID } from 'node:crypto';

import { PostChangeStackComment } from '@change-review/application/services/post-change-stack-comment.service';
import { firstOf, lastOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { oracleProperty } from '@tanstack/oracles';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { type Files, gitRepository } from './support/git-repository';
import { judgedBy, racedPremises } from './support/laws.mjs';
import * as schema from './support/schema';
import { and, eq, inArray, isNull, like, or, sql } from './support/sql';
import {
  type Change,
  type Drafting,
  layered,
  type Stack,
  StackFlow,
} from './support/stack-flow';

const API: Files = {
  'src/queue.ts': 'export const queue = [];\n',
  'src/worker.ts': 'export const pace = 1;\n',
  'src/limits.ts': 'export const limit = 1;\n',
};

const VARIANTS = 3;

type Action =
  | 'message'
  | 'open the task'
  | 'open the run'
  | 'open the pull request'
  | 'push'
  | 'events again'
  | 'time passes'
  | 'pause'
  | 'restart';

interface History {
  readonly actions: readonly Action[];
  /** What each run changes, one after another. */
  readonly variants: readonly number[];
  /** How each draft goes, one after another, at least once each if there are as many drafts. */
  readonly drafts: readonly ('good' | 'broken' | 'none')[];
  /** Whether each layer passes its check, one after another. */
  readonly passes: readonly boolean[];
  readonly throughPolish: boolean;
  /** Two people open its first stack at once, while its agent works and the stack is held. */
  readonly isOpenedByTwo?: boolean;
}

// Each task lives through one of them, all of them at once.
const HISTORIES: readonly History[] = [
  {
    actions: [
      'open the run',
      'open the run',
      'push',
      'push',
      'time passes',
      'message',
      'message',
      'pause',
      'open the task',
      'restart',
      'open the task',
    ],
    variants: [2, 2, 1],
    drafts: ['broken', 'good', 'good'],
    passes: [true, true, true],
    throughPolish: false,
  },
  {
    actions: [
      'message',
      'open the pull request',
      'open the task',
      'open the run',
    ],
    variants: [1, 0, 0],
    drafts: ['none', 'good', 'good', 'good', 'broken', 'good', 'good', 'good'],
    passes: [true, true],
    throughPolish: true,
    isOpenedByTwo: true,
  },
  {
    actions: [
      'open the task',
      'open the pull request',
      'message',
      'events again',
      'open the run',
    ],
    variants: [1, 2, 1, 1, 1],
    drafts: ['good', 'good', 'good', 'good', 'good', 'good', 'good'],
    passes: [true, true, true, true],
    throughPolish: true,
    isOpenedByTwo: true,
  },
  {
    actions: [
      'message',
      'message',
      'time passes',
      'message',
      'push',
      'open the pull request',
    ],
    variants: [0, 1, 1, 1, 1],
    drafts: ['good'],
    passes: [true, true],
    throughPolish: true,
  },
  {
    actions: [
      'pause',
      'pause',
      'events again',
      'open the task',
      'open the run',
      'pause',
    ],
    variants: [2, 1],
    drafts: ['good', 'good', 'good', 'good', 'good', 'broken', 'good'],
    passes: [true],
    throughPolish: true,
  },
  {
    actions: [
      'pause',
      'push',
      'push',
      'open the task',
      'open the run',
      'message',
      'push',
      'pause',
      'push',
      'open the run',
    ],
    variants: [0],
    drafts: ['good', 'good', 'good'],
    passes: [true],
    throughPolish: true,
  },
  {
    actions: [
      'events again',
      'events again',
      'open the pull request',
      'open the pull request',
      'open the pull request',
    ],
    variants: [0, 2, 1, 0, 2, 0],
    drafts: ['good', 'good', 'good'],
    passes: [true],
    throughPolish: true,
  },
  {
    actions: [
      'open the task',
      'time passes',
      'time passes',
      'message',
      'time passes',
      'open the run',
      'pause',
      'events again',
      'message',
      'message',
      'open the task',
    ],
    variants: [1, 1],
    drafts: ['good', 'good', 'good', 'good', 'good', 'good'],
    passes: [true],
    throughPolish: true,
  },
  {
    actions: ['open the run', 'message', 'open the task'],
    variants: [0],
    drafts: ['none'],
    passes: [true, true],
    throughPolish: true,
  },
  {
    actions: [
      'events again',
      'pause',
      'events again',
      'open the pull request',
      'open the task',
    ],
    variants: [1, 2],
    drafts: ['broken', 'good', 'broken', 'good', 'good', 'broken'],
    passes: [true, false, true, true, false, true, false, true, true, true],
    throughPolish: true,
  },
  {
    actions: [
      'push',
      'open the pull request',
      'message',
      'time passes',
      'push',
      'open the pull request',
      'open the run',
      'events again',
    ],
    variants: [1, 1],
    drafts: ['good', 'good', 'good', 'good', 'good', 'good'],
    passes: [true, false, true, true, true, true, true, true],
    throughPolish: true,
  },
  {
    actions: [
      'time passes',
      'open the task',
      'pause',
      'push',
      'push',
      'time passes',
      'push',
      'open the run',
    ],
    variants: [0, 1, 1],
    drafts: ['good', 'good', 'good', 'good', 'good', 'good'],
    passes: [true, true],
    throughPolish: false,
  },
];

// How long the tasks may need to come to rest on a machine that is busy with other work.
const REST_MS = 180_000;
// Each round carries out the next session or check, and all twelve tasks need about 45. More than this is work without end, not a slow machine.
const MOST_ROUNDS = 150;

const after = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Takes the items one after another, and starts over at the end until the task has lived. */
const cycle = <T,>(items: readonly T[], atRest?: T) => {
  let at = -1;
  return (isLiving = true): T => {
    at += 1;
    return !isLiving && at >= items.length && atRest !== undefined
      ? atRest
      : present(items[at % items.length]);
  };
};

let flow: StackFlow;
let changes: readonly Change[];

const placedOnce = (stack: Stack): boolean => {
  const all = stack.files.flatMap((file) => file.hunks.map((each) => each.id));
  const placed = stack.cohorts.flatMap((cohort) =>
    cohort.layers.flatMap((layer) => layer.hunks.map((each) => each.hunk)),
  );

  return JSON.stringify(all.sort()) === JSON.stringify(placed.sort());
};

const broken = ({ hunks }: Drafting): unknown =>
  layered(
    [...hunks, ...hunks.slice(0, 1)],
    [...hunks.map((each) => [each.path]), [present(hunks[0]).path]],
  );

const eventsAgain = async (taskId: string): Promise<void> => {
  await flow.db
    .update(schema.eventDelivery)
    .set({ deliveredAt: null, attempts: 0, dueAt: new Date() })
    .where(
      and(
        like(schema.eventDelivery.subscriber, 'change-review.%'),
        inArray(
          schema.eventDelivery.eventId,
          flow.db
            .select({ id: schema.eventOutbox.id })
            .from(schema.eventOutbox)
            .where(
              sql`${schema.eventOutbox.payload}::text like ${`%${taskId}%`}`,
            ),
        ),
      ),
    );
};

const awaitsPerson = async (taskId: string): Promise<boolean> => {
  const [task] = await flow.db
    .select({ awaited: schema.task.awaitedTurnAttempt })
    .from(schema.task)
    .where(eq(schema.task.id, taskId));

  return present(task).awaited !== null;
};

const quiet = async (taskId: string): Promise<boolean> => {
  await flow.waitedOut(taskId);
  const stacks = await flow.stored(taskId);
  const checks = await flow.db
    .select({ status: schema.stackCheck.status })
    .from(schema.stackCheck)
    .where(
      inArray(
        schema.stackCheck.stackId,
        stacks.map((each) => each.id),
      ),
    );
  const pushes = await flow.db
    .select({ status: schema.pushDiff.status })
    .from(schema.pushDiff)
    .where(eq(schema.pushDiff.taskId, taskId));

  return (
    (await awaitsPerson(taskId)) &&
    lastOf(stacks)?.held === false &&
    stacks.every(
      (each) => (each.state !== 'generating' || each.held) && !each.redrafting,
    ) &&
    checks.every(
      ({ status }) => status === 'checked' || status === 'skipped',
    ) &&
    pushes.every(({ status }) => status !== 'waiting')
  );
};

/**
 * Two people open the held stacks of a task, and both have read them before either writes: nobody locks a stack that
 * they look at, so only its version tells the second one that it was written meanwhile. How many wrote at once.
 */
const openedByTwo = async (taskId: string): Promise<number> => {
  await flow.delivered();
  let opening: Promise<unknown> = Promise.resolve();
  let writers = 0;

  await flow.db.transaction(async (holding) => {
    const held = await holding
      .select({ id: schema.changeStack.id })
      .from(schema.changeStack)
      .where(
        and(
          eq(schema.changeStack.taskId, taskId),
          eq(schema.changeStack.held, true),
        ),
      )
      .for('update');

    if (held.length === 0) {
      return;
    }

    opening = Promise.all([flow.page(taskId), flow.page(taskId)]);
    // Awaited below, after the rows are let go.
    opening.catch(() => undefined);

    for (let look = 0; look < 200 && writers < 2; look += 1) {
      await after(50);
      // The first waits for this transaction, the next one for the first.
      const { rows } = await holding.execute(sql`
        with first as (
          select pid from pg_locks
          where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))
        )
        select pid from first
        union
        select pid from pg_locks
        where not granted and pg_blocking_pids(pid) && array(select pid from first)
      `);
      writers = rows.length;
    }
  });
  await opening;

  return writers;
};

let pullRequests = 1_000;

/** One task living through its history, while the others live through theirs. */
const lived = async (
  taskId: string,
  history: History,
): Promise<string | null> => {
  let url: string | null = null;
  const number = (pullRequests += 1);

  for (const action of history.actions) {
    await after(40);

    switch (action) {
      case 'message':
        await flow.said(taskId, 'Please look again.');
        break;
      case 'open the task':
        await Promise.all([flow.page(taskId), flow.page(taskId)]);
        break;
      case 'open the run': {
        const runId = firstOf(await flow.stored(taskId))?.runId;
        if (typeof runId === 'string') {
          await flow.runPage(runId);
        }
        break;
      }
      case 'open the pull request':
        url ??= await flow.pullRequestOpened(taskId, 'api', number);
        break;
      case 'push':
        if (url !== null) {
          await flow.pushed('api', number, {
            head: randomUUID().replaceAll('-', '').padEnd(40, '0'),
            baseTip: present(changes[0]).base,
            by: 'grace',
          });
        }
        break;
      case 'events again':
        await eventsAgain(taskId);
        break;
      case 'time passes':
        await flow.waitedOut(taskId);
        break;
      case 'restart':
        await flow.restarted();
        break;
      case 'pause':
        await after(400);
        break;
    }
  }

  return url;
};

beforeAll(async () => {
  flow = new StackFlow(`owner-${randomUUID().slice(0, 8)}`, {
    api: await gitRepository(API),
  });
  await flow.open();
  await flow.joined();
  changes = await Promise.all(
    Array.from({ length: VARIANTS }, (_, variant) =>
      present(flow.repositories.api).changedTo({
        ...API,
        'src/queue.ts': 'export const queue = [1];\n',
        'src/worker.ts': `export const pace = ${variant + 2};\n`,
        ...(variant === 0
          ? {}
          : { 'src/limits.ts': `export const limit = ${variant + 2};\n` }),
      }),
    ),
  );
  await flow.db.execute(sql`
    create table stale_write (id text, was int, became int, state text, back_to text);
  `);
  await flow.db.execute(sql`
    create function note_stale_write() returns trigger language plpgsql as $$
    begin
      if new.version <> old.version + 1
        or (old.state <> 'generating' and new.state = 'generating') then
        insert into stale_write values (old.id, old.version, new.version, old.state::text, new.state::text);
      end if;
      return new;
    end $$;
  `);
  // Of version, so also for a server that writes the version that another one has just written.
  await flow.db.execute(sql`
    create trigger note_stale_write before update of version on change_stack
      for each row execute function note_stale_write();
  `);
}, 120_000);

afterAll(async () => {
  await flow.close();
}, 60_000);

const planOf = (history: History) => ({
  variant: cycle(history.variants),
  draft: cycle(history.drafts, 'good'),
  passes: cycle(history.passes, true),
  polishes: history.throughPolish,
  isOpenedByTwo: history.isOpenedByTwo === true,
});

/** What each task goes through. */
const plans = new Map<string, ReturnType<typeof planOf>>();
const taskOfRun = new Map<string, string>();
const stackPlan = new Map<string, string>();

interface LivedTask {
  readonly history: History;
  readonly isHeld: boolean;
  /** The state of each shown stack that has a hunk in no layer or in two. */
  readonly misplaced: readonly string[];
  readonly redrafts: readonly number[];
  readonly checks: readonly number[];
  /** What the pull request says at rest, and after one more look at the task. */
  readonly comments: readonly string[];
  readonly commentsAgain: readonly string[];
}

interface Lived {
  /** The tasks that never came to rest, with what they still wait for. */
  readonly restless: readonly object[];
  /** How long the others took, to tell a slow machine from a history without end. */
  readonly rounds: { readonly all: number; readonly sinceNews: number };
  readonly draftedTwice: readonly string[];
  readonly staleWrites: readonly object[];
  readonly sessions: number;
  /** The most that wrote one stack at once, each after reading it before the others wrote. */
  readonly writersAtOnce: number;
  readonly tasks: readonly LivedTask[];
}

const learnStacks = async (): Promise<void> => {
  for (const { id, taskId } of await flow.db
    .select({ id: schema.changeStack.id, taskId: schema.changeStack.taskId })
    .from(schema.changeStack)) {
    if (taskId !== null) {
      stackPlan.set(id, taskId);
    }
  }
};

/** The events of the task and of its run that no server has delivered, such as the order of a run. */
const undelivered = async (taskId: string): Promise<readonly object[]> => {
  const [task] = await flow.db
    .select({ runId: schema.task.currentRunId })
    .from(schema.task)
    .where(eq(schema.task.id, taskId));
  const ids = [taskId, present(task).runId ?? taskId];

  return flow.db
    .select({
      subscriber: schema.eventDelivery.subscriber,
      attempts: schema.eventDelivery.attempts,
      dueAt: schema.eventDelivery.dueAt,
      lastError: schema.eventDelivery.lastError,
    })
    .from(schema.eventDelivery)
    .innerJoin(
      schema.eventOutbox,
      eq(schema.eventOutbox.id, schema.eventDelivery.eventId),
    )
    .where(
      and(
        isNull(schema.eventDelivery.deliveredAt),
        or(
          ...ids.map((id) =>
            like(sql`${schema.eventOutbox.payload}::text`, `%${id}%`),
          ),
        ),
      ),
    );
};

const stillWaits = async (
  taskId: string,
  history: History,
): Promise<object> => ({
  history,
  awaitsPerson: await awaitsPerson(taskId),
  undelivered: await undelivered(taskId),
  checks: await flow.db
    .select()
    .from(schema.stackCheck)
    .where(eq(schema.stackCheck.taskId, taskId)),
  pushes: await flow.db
    .select()
    .from(schema.pushDiff)
    .where(eq(schema.pushDiff.taskId, taskId)),
  stacks: (await flow.stored(taskId)).map(
    ({ id, state, held, redrafting, jobAttempts, jobDueAt }) => ({
      id,
      state,
      held,
      redrafting,
      jobAttempts,
      jobDueAt,
    }),
  ),
});

const redraftsOf = async (stackId: string): Promise<number> =>
  new Set(
    (await flow.sessionsOf(stackId)).flatMap(({ key }) => {
      const check = /:redraft:(\w+):/.exec(key)?.[1];
      return check === undefined ? [] : [check];
    }),
  ).size;

const lookedAt = async (
  taskId: string,
  history: History,
  url: string | null,
): Promise<LivedTask> => {
  const stacks = await flow.stored(taskId);
  const said = () => (url === null ? [] : flow.commentsOn(url));
  const misplaced = (await flow.page(taskId))
    .filter((shown) => !placedOnce(shown))
    .map(({ state }) => state);
  const comments = said();
  await flow.app.get(PostChangeStackComment).ofTask(TaskId.of(taskId));

  return {
    history,
    // A task without a stack never came to rest, which `restless` tells.
    isHeld: lastOf(stacks)?.held === true,
    misplaced,
    redrafts: await Promise.all(stacks.map(({ id }) => redraftsOf(id))),
    checks: stacks.map(
      ({ id }) =>
        flow.checked.filter(({ check }) => check.stackId === id).length,
    ),
    comments,
    commentsAgain: said(),
  };
};

const livedThrough = async (histories: readonly History[]): Promise<Lived> => {
  const taskIds: string[] = [];
  const planOfTask = (taskId: string) => present(plans.get(taskId));
  const planOfStack = (stackId: string) =>
    planOfTask(present(stackPlan.get(stackId)));
  let isLiving = true;
  let writersAtOnce = 0;

  flow.does({
    changes: async (runId) => {
      const [task] = await flow.db
        .select({ id: schema.task.id })
        .from(schema.task)
        .where(eq(schema.task.currentRunId, runId));
      taskOfRun.set(runId, present(task).id);

      return {
        api: present(changes[planOfTask(present(task).id).variant()]),
      };
    },
    handedOver: async (runId) => {
      const taskId = present(taskOfRun.get(runId));
      const plan = planOfTask(taskId);

      if (plan.isOpenedByTwo) {
        plan.isOpenedByTwo = false;
        writersAtOnce = Math.max(writersAtOnce, await openedByTwo(taskId));
      }
    },
    next: (runId) => {
      const plan = planOfTask(present(taskOfRun.get(runId)));
      const polishes = plan.polishes;
      plan.polishes = false;
      return polishes ? 'polish' : 'review';
    },
    submissions: (drafting) => {
      const stackId = present(drafting.key.split(':')[0]);
      const how = planOfStack(stackId).draft(isLiving);
      return how === 'none'
        ? []
        : [how === 'good' ? layered(drafting.hunks) : broken(drafting)];
    },
    passes: async (_, step, stackId) => {
      await learnStacks();
      return step === 'whole' || planOfStack(stackId).passes(isLiving);
    },
    pushed: async () => present(changes[1]),
  });

  for (const history of histories) {
    const taskId = await flow.addedTask();
    plans.set(taskId, planOf(history));
    taskIds.push(taskId);
    await flow.startedOf(taskId);
  }

  const working = [1, 2].map(async () => {
    while (isLiving) {
      await learnStacks();
      await flow.workedOnce();
    }
  });
  const urls = await Promise.all(
    taskIds.map((taskId, at) => lived(taskId, present(histories[at]))),
  ).finally(() => {
    isLiving = false;
  });
  await Promise.all(working);

  let restless: readonly string[] = taskIds;
  let rounds = 0;
  let newsAt = 0;
  let news = '';
  const restlessOf = async (ids: readonly string[]) => {
    const calm = await Promise.all(ids.map(quiet));
    return ids.filter((_, at) => !calm[at]);
  };
  await flow
    .until(async () => {
      await learnStacks();
      await flow.delivered();
      restless = await restlessOf(restless);
      // One that was at rest may have more to do by now.
      if (restless.length === 0) {
        restless = await restlessOf(taskIds);
      }
      rounds += 1;

      const now = [
        flow.drafted.length,
        flow.checked.length,
        ...restless,
      ].join();
      if (now !== news) {
        news = now;
        newsAt = rounds;
      }
      return restless.length === 0 || rounds >= MOST_ROUNDS;
    }, REST_MS)
    .catch((error: unknown) => {
      if (restless.length === 0) {
        throw error;
      }
    });
  flow.sandboxesGone();

  const drafted = flow.drafted.map((each) => each.key);

  return {
    restless: await Promise.all(
      restless.map((taskId) =>
        stillWaits(taskId, present(histories[taskIds.indexOf(taskId)])),
      ),
    ),
    rounds: { all: rounds, sinceNews: rounds - newsAt },
    draftedTwice: drafted.filter((key, at) => drafted.indexOf(key) !== at),
    staleWrites: (await flow.db.execute(sql`select * from stale_write`)).rows,
    sessions: drafted.length,
    writersAtOnce,
    tasks: await Promise.all(
      taskIds.map((taskId, at) =>
        lookedAt(taskId, present(histories[at]), urls[at] ?? null),
      ),
    ),
  };
};

// Each law reads the same lives: the tasks live through their histories once.
let lives: Promise<Lived> | null = null;

const { counted, neverMet } = racedPremises<Lived>({
  'a draft is ordered': ({ sessions }) => sessions > 0,
  'two write a stack that both read before': ({ writersAtOnce }) =>
    writersAtOnce > 1,
  'a stack is checked': ({ tasks }) =>
    tasks.some(({ checks }) => checks.some((count) => count > 0)),
  'a stack is drafted again after its check': ({ tasks }) =>
    tasks.some(({ redrafts }) => redrafts.some((count) => count > 0)),
  'a pull request gets a comment': ({ tasks }) =>
    tasks.some(({ comments }) => comments.length > 0),
});

const eachTask =
  (holds: (task: LivedTask) => boolean) =>
  ({ tasks }: Lived): boolean =>
    tasks.every(holds);

const withTasks =
  (shows: Partial<LivedTask>) =>
  (outcome: Lived): Lived => ({
    ...outcome,
    tasks: outcome.tasks.map((task) => ({ ...task, ...shows })),
  });

oracleProperty({
  id: 'change-stack-races',
  law: {
    statement:
      'Whatever people, pushes, repeated events and a server that stops do to many tasks at once, every task comes to rest, and its newest change stack is not held any more. No session is ordered twice, no server writes over what another one wrote, and no finished stack is generated again. Each shown stack has every hunk in one layer. A stack is drafted again after at most one check, and checked at most twice. The pull request has one comment at most, and it already says the newest.',
    authority:
      "The race test it replaces (#1757), 'keep their laws in round $round', and the unit rules behind it: change-stack.aggregate.ts for the drafts, stack-check.aggregate.ts (MAX_REDRAFTS is 1), and post-change-stack-comment.service.ts for the comment.",
    limits:
      'Twelve tasks with one repository each, side by side in one workspace, on two servers in one process, of which one stops and starts once. Postgres and the clock decide who comes first, so a run covers one order. Once a task has lived, each draft and check that its history names still goes as it says, and all after them succeed. Which layers a stack has, and what is said about a check, is in the change-review-stack oracles.',
  },
  owns: [
    'src/contexts/change-review/application/services/work-change-stacks.service.ts#WorkChangeStacks.processDue',
    'src/contexts/change-review/application/services/post-change-stack-comment.service.ts#PostChangeStackComment.ofTask',
    'src/contexts/change-review/infrastructure/persistence/drizzle/repositories/change-stack.repository.ts#DrizzleChangeStackRepository.save',
    'src/contexts/change-review/infrastructure/persistence/drizzle/repositories/change-stack.repository.ts#DrizzleChangeStackRepository.nextDueJob',
  ],
  histories: [HISTORIES],
  label: (histories) => `${histories.length} tasks at once`,
  timeout: 420_000,
  ...judgedBy<readonly History[], Lived>(
    (histories) => (lives ??= counted(livedThrough)(histories)),
    [
      {
        law: 'every task comes to rest',
        holds: ({ restless }) => restless.length === 0,
        broken: { shows: (each) => ({ ...each, restless: [{}] }) },
      },
      {
        law: 'no session is ordered twice',
        holds: ({ draftedTwice }) => draftedTwice.length === 0,
        broken: { shows: (each) => ({ ...each, draftedTwice: ['a:1'] }) },
      },
      {
        law: 'no server writes over what another one wrote',
        holds: ({ staleWrites }) => staleWrites.length === 0,
        broken: { shows: (each) => ({ ...each, staleWrites: [{}] }) },
      },
      {
        law: 'the newest stack is not held',
        holds: eachTask(({ isHeld }) => !isHeld),
        broken: { shows: withTasks({ isHeld: true }) },
      },
      {
        law: 'each hunk is in one layer',
        holds: eachTask(({ misplaced }) => misplaced.length === 0),
        broken: { shows: withTasks({ misplaced: ['completed'] }) },
      },
      {
        law: 'a stack is drafted again after one check at most',
        holds: eachTask(({ redrafts }) => redrafts.every((count) => count < 2)),
        broken: { shows: withTasks({ redrafts: [2] }) },
      },
      {
        law: 'a stack is checked twice at most',
        holds: eachTask(({ checks }) => checks.every((count) => count < 3)),
        broken: { shows: withTasks({ checks: [3] }) },
      },
      {
        law: 'a pull request has one comment at most',
        holds: eachTask(({ comments }) => comments.length < 2),
        broken: {
          shows: withTasks({ comments: ['a', 'b'], commentsAgain: ['a', 'b'] }),
        },
      },
      {
        law: 'the comment says the newest',
        holds: eachTask(
          ({ comments, commentsAgain }) =>
            JSON.stringify(comments) === JSON.stringify(commentsAgain),
        ),
        broken: { shows: withTasks({ commentsAgain: ['newer'] }) },
      },
    ],
  ),
});

it('comes to each premise of its laws', () => {
  expect(neverMet()).toEqual([]);
});
