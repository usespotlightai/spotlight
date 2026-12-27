import { randomUUID } from 'node:crypto';

import { PostChangeStackComment } from '@change-review/application/services/post-change-stack-comment.service';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Files, gitRepository } from './support/git-repository';
import * as schema from './support/schema';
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

const ACTIONS = [
  'message',
  'open the task',
  'open the run',
  'open the pull request',
  'push',
  'events again',
  'time passes',
  'pause',
  'restart',
] as const;

type Action = (typeof ACTIONS)[number];

interface History {
  readonly actions: readonly Action[];
  /** What each run changes, one after another. */
  readonly variants: readonly number[];
  /** How each draft goes, one after another. */
  readonly drafts: readonly ('good' | 'broken' | 'none')[];
  /** Whether each layer passes its check, one after another. */
  readonly passes: readonly boolean[];
  readonly throughPolish: boolean;
}

const HISTORY: fc.Arbitrary<History> = fc.record({
  actions: fc.array(
    fc.oneof(
      ...ACTIONS.map((action) => ({
        weight: action === 'restart' ? 1 : 4,
        arbitrary: fc.constant(action),
      })),
    ),
    { minLength: 3, maxLength: 12 },
  ),
  variants: fc.array(fc.nat(VARIANTS - 1), { minLength: 1, maxLength: 6 }),
  drafts: fc.array(
    fc.oneof(
      { weight: 8, arbitrary: fc.constant('good' as const) },
      { weight: 1, arbitrary: fc.constant('broken' as const) },
      { weight: 1, arbitrary: fc.constant('none' as const) },
    ),
    { minLength: 1, maxLength: 8 },
  ),
  passes: fc.array(
    fc.oneof(
      { weight: 5, arbitrary: fc.constant(true) },
      { weight: 1, arbitrary: fc.constant(false) },
    ),
    { minLength: 1, maxLength: 12 },
  ),
  throughPolish: fc.boolean(),
});

// oxlint-disable-next-line node/no-process-env -- repeats the histories of an earlier run
const SEED = Number(process.env.STACK_RACES_SEED ?? 20_261_226);
// oxlint-disable-next-line node/no-process-env -- sets how long the histories go on
const ROUNDS = Number(process.env.STACK_RACES_ROUNDS ?? 2);
const TASKS_AT_ONCE = 6;

const after = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Takes the items one after another, and starts over at the end. */
const cycle = <T>(items: readonly T[]) => {
  let at = -1;
  return (): T => {
    at += 1;
    return present(items[at % items.length]);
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
    itemAt(stacks, stacks.length - 1)?.held === false &&
    stacks.every(
      (each) => (each.state !== 'generating' || each.held) && !each.redrafting,
    ) &&
    checks.every(
      ({ status }) => status === 'checked' || status === 'skipped',
    ) &&
    pushes.every(({ status }) => status !== 'waiting')
  );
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
      if new.version is distinct from old.version
        and (new.version <> old.version + 1
          or (old.state <> 'generating' and new.state = 'generating')) then
        insert into stale_write values (old.id, old.version, new.version, old.state::text, new.state::text);
      end if;
      return new;
    end $$;
  `);
  await flow.db.execute(sql`
    create trigger note_stale_write before update on change_stack
      for each row execute function note_stale_write();
  `);
}, 120_000);

afterAll(async () => {
  await flow.close();
}, 60_000);

const planOf = (history: History) => ({
  variant: cycle(history.variants),
  draft: cycle(history.drafts),
  passes: cycle(history.passes),
  polishes: history.throughPolish,
});

/** What each task goes through. Work of a round before can still go on in the next one. */
const plans = new Map<string, ReturnType<typeof planOf>>();
const taskOfRun = new Map<string, string>();
const stackPlan = new Map<string, string>();

describe('change stacks of many tasks on two control planes, one of which stops now and then', () => {
  it.each(
    fc
      .sample(
        fc.array(HISTORY, {
          minLength: TASKS_AT_ONCE,
          maxLength: TASKS_AT_ONCE,
        }),
        { seed: SEED, numRuns: ROUNDS },
      )
      .map((histories, round) => ({ round, histories })),
  )(
    'keep their laws in round $round',
    async ({ histories }) => {
      const taskIds: string[] = [];
      const planOfTask = (taskId: string) => present(plans.get(taskId));
      const planOfRun = async (runId: string) => {
        const [task] = await flow.db
          .select({ id: schema.task.id })
          .from(schema.task)
          .where(eq(schema.task.currentRunId, runId));
        const taskId = task.id;
        taskOfRun.set(runId, taskId);
        return planOfTask(taskId);
      };
      const planOfStack = (stackId: string) =>
        planOfTask(present(stackPlan.get(stackId)));
      const learnStacks = async () => {
        for (const { id, taskId } of await flow.db
          .select({
            id: schema.changeStack.id,
            taskId: schema.changeStack.taskId,
          })
          .from(schema.changeStack)) {
          if (taskId !== null) {
            stackPlan.set(id, taskId);
          }
        }
      };
      let rough = true;

      flow.does({
        changes: async (runId) => {
          const plan = await planOfRun(runId);
          return { api: present(changes[plan.variant()]) };
        },
        next: (runId) => {
          const plan = planOfTask(present(taskOfRun.get(runId)));
          const polishes = plan.polishes;
          plan.polishes = false;
          return polishes ? 'polish' : 'review';
        },
        submissions: (drafting) => {
          const stackId = present(drafting.key.split(':')[0]);
          const how = rough ? planOfStack(stackId).draft() : 'good';
          return how === 'none'
            ? []
            : [how === 'good' ? layered(drafting.hunks) : broken(drafting)];
        },
        passes: async (_, step, stackId) => {
          await learnStacks();
          return !rough || step === 'whole' || planOfStack(stackId).passes();
        },
        pushed: async () => present(changes[1]),
      });

      for (const history of histories) {
        const taskId = await flow.addedTask();
        plans.set(taskId, planOf(history));
        taskIds.push(taskId);
        await flow.startedOf(taskId);
      }

      let living = true;
      const working = [1, 2].map(async () => {
        while (living) {
          await learnStacks();
          await flow.workedOnce();
        }
      });
      const urls = await Promise.all(
        taskIds.map((taskId, at) => lived(taskId, present(histories[at]))),
      ).finally(() => {
        living = false;
      });
      await Promise.all(working);
      rough = false;

      const restless = async (): Promise<string[]> => {
        await learnStacks();
        await flow.delivered();
        const calm = await Promise.all(taskIds.map(quiet));
        return taskIds.filter((_, at) => !calm[at]);
      };
      await flow
        .until(async () => (await restless()).length === 0, 60_000)
        .catch(async (error: unknown) => {
          const left = await Promise.all(
            (await restless()).map(async (taskId) => ({
              history: histories[taskIds.indexOf(taskId)],
              awaitsPerson: await awaitsPerson(taskId),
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
            })),
          );
          throw new Error(
            `Never quiet: ${JSON.stringify(left)}: ${String(error)}`,
          );
        });
      flow.sandboxesGone();

      const drafted = flow.drafted.map((each) => each.key);
      expect(drafted).toHaveLength(new Set(drafted).size);
      expect(
        (await flow.db.execute(sql`select * from stale_write`)).rows,
      ).toEqual([]);

      for (const [at, taskId] of taskIds.entries()) {
        const stacks = await flow.stored(taskId);
        const newest = present(stacks[stacks.length - 1]);
        const about = JSON.stringify(histories[at]);

        expect(newest.held, `held for ever: ${about}`).toBe(false);

        for (const shown of await flow.page(taskId)) {
          expect(
            placedOnce(shown),
            `places each hunk of a ${shown.state} stack once: ${about}`,
          ).toBe(true);
        }

        for (const { id } of stacks) {
          const redrafts = new Set(
            (await flow.sessionsOf(id)).flatMap(({ key }) => {
              const check = /:redraft:(\w+):/.exec(key)?.[1];
              return check === undefined ? [] : [check];
            }),
          );
          expect(redrafts.size, `redrafts once: ${about}`).toBeLessThan(2);
          expect(
            flow.checked.filter(({ check }) => check.stackId === id).length,
            `checks at most twice: ${about}`,
          ).toBeLessThan(3);
        }

        const url = urls[at];
        const said = typeof url === 'string' ? flow.commentsOn(url) : [];
        await flow.app.get(PostChangeStackComment).ofTask(TaskId.of(taskId));
        const saidNow = typeof url === 'string' ? flow.commentsOn(url) : [];

        expect(said.length, `comments at most once: ${about}`).toBeLessThan(2);
        expect(saidNow, `says the newest: ${about}`).toEqual(said);
      }
    },
    240_000,
  );
});
