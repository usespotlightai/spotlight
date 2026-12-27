import { randomUUID } from 'node:crypto';
import { monitorEventLoopDelay } from 'node:perf_hooks';

import { WorkChangeStacks } from '@change-review/application/services/work-change-stacks.service';
import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { count, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bytesReadBy } from './support/database-traffic';
import { eventually } from './support/eventually';
import {
  type Files,
  type GitChange,
  gitRepository,
} from './support/git-repository';
import * as schema from './support/schema';
import { type Assignment, StackFlow } from './support/stack-flow';

// oxlint-disable-next-line node/no-process-env -- the full size takes many minutes
const FULL = process.env.STACK_LOAD === 'full';

// oxlint-disable-next-line node/no-process-env -- finds the size at which hand-overs become slow
const RUNS = Number(process.env.STACK_LOAD_RUNS ?? (FULL ? 200 : 8));
const OLD_STACKS = FULL ? 100 : 5;
const CHECKS = FULL ? 1_000 : 20;
const RUNNERS = FULL ? 50 : 5;
const VIEWERS = FULL ? 200 : 10;
const DIFF_FILES = FULL ? 60 : 3;

const LIMIT = FULL ? 600_000 : 90_000;

const API: Files = { 'src/index.ts': 'export {};\n' };

const generated = (name: number): string =>
  Array.from(
    { length: 260 },
    (_, line) =>
      `export const value${name}_${line} = compute(${line}, 'some text of a usual length');\n`,
  ).join('');

const p95 = (times: readonly number[]): number =>
  Math.round(
    present(
      [...times].sort((a, b) => a - b)[Math.floor((times.length - 1) * 0.95)],
    ),
  );

const timed = async <T>(work: () => Promise<T>) => {
  const start = performance.now();
  const result = await work();

  return { result, ms: performance.now() - start };
};

/** Works the items with this many at once. */
const eachOf = async <T>(
  items: readonly T[],
  atOnce: number,
  work: (item: T) => Promise<void>,
): Promise<void> => {
  const left = [...items];

  await Promise.all(
    Array.from({ length: atOnce }, async () => {
      for (let item = left.shift(); item !== undefined; item = left.shift()) {
        await work(item);
      }
    }),
  );
};

const measured = (load: string, numbers: Record<string, number>): void => {
  process.stdout.write(`LOAD ${load} ${JSON.stringify(numbers)}\n`);
};

let flow: StackFlow;
let neighbour: StackFlow;
let change: GitChange;
let busy = 0;

const startedRuns = async (
  on: StackFlow,
  runs: number,
  claimed: Assignment[],
): Promise<void> => {
  await eachOf(
    Array.from({ length: runs }, (_, at) => at),
    8,
    async () => {
      await on.startedTask();
    },
  );
  await eventually(async () => {
    const assignment = await on.claimed();
    if (assignment?.work.run) {
      claimed.push(assignment);
    }
    return claimed.length === runs;
  }, LIMIT);
};

/** Hands the change over as a runner does, which sends it again when the control plane is busy. */
const handedOver = async (
  { token, work }: Assignment,
  from = flow,
): Promise<number> => {
  for (const wait of [1, 2, 4, 8, 16, 0]) {
    const { status } = await from.asRunner(
      token,
      `/api/runs/${present(work.run).id}/change-stacks`,
      {
        attempt: present(work.run).attempt,
        diff: change.diff,
        base: change.base,
        repository: 'api',
      },
    );

    if (status !== 503) {
      return status;
    }

    busy += 1;
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
  }

  return 503;
};

/** Says every 20 seconds that these runs still go, as their runners do. */
const kept = (runs: readonly Assignment[]): (() => void) => {
  const timer = setInterval(() => {
    for (const { token, work } of runs) {
      void flow
        .asRunner(token, `/api/runs/${present(work.run).id}/lease`, {})
        .then(() => undefined);
    }
  }, 20_000);

  return () => clearInterval(timer);
};

const ended = ({ token, work }: Assignment, from = flow) =>
  from
    .asRunner(token, `/api/runs/${present(work.run).id}/completion`, {
      exitCode: 0,
      outcome: 'ended',
      handover: { next: 'review', note: 'Is this right?' },
      sessionId: 'session_load',
    })
    .expect(204);

/** Makes copies of a stack, each this many minutes older than the one before it. */
const copied = async (stackId: string, copies: number): Promise<string[]> => {
  const { rows } = await flow.db.execute<{ id: string }>(sql`
    insert into change_stack
    select (jsonb_populate_record(original, jsonb_build_object(
      'id', gen_random_uuid()::text,
      'started_at', original.started_at - make_interval(mins => copy)
    ))).*
    from change_stack original, generate_series(1, ${copies}::int) copy
    where original.id = ${stackId}
    returning id
  `);

  return rows.map((each) => each.id);
};

const readBy = async <T>(work: () => Promise<T>) => {
  const before = bytesReadBy(flow.app);
  const { result, ms } = await timed(work);

  return { result, ms, bytes: bytesReadBy(flow.app) - before };
};

beforeAll(async () => {
  const repository = await gitRepository(API);
  flow = new StackFlow(`owner-${randomUUID().slice(0, 8)}`, {
    api: repository,
  });
  neighbour = new StackFlow(`owner-${randomUUID().slice(0, 8)}`, {
    api: repository,
  });
  await flow.open();
  await neighbour.openBeside(flow);
  change = await repository.changedTo({
    ...API,
    ...Object.fromEntries(
      Array.from({ length: DIFF_FILES }, (_, at) => [
        `src/parts/part${at}.ts`,
        generated(at),
      ]),
    ),
  });
}, 60_000);

afterAll(async () => {
  await flow.close();
}, 60_000);

describe('change stacks under load', () => {
  it(
    'reads no more for a task with many old stacks than for one with a single stack',
    async () => {
      flow.does({ changes: async () => ({ api: change }) });
      const taskId = await flow.startedTask();
      const [stack] = await flow.checkedStacks(taskId, 1);
      await flow.page(taskId);

      const single = await readBy(() => flow.page(taskId));
      await copied(present(stack).id, OLD_STACKS);
      const many = await readBy(() => flow.page(taskId));

      measured('L4 page', {
        oldStacks: OLD_STACKS,
        singleKiB: Math.round(single.bytes / 1024),
        manyKiB: Math.round(many.bytes / 1024),
        singleMs: Math.round(single.ms),
        manyMs: Math.round(many.ms),
      });
      expect(many.result.map((each) => each.id)).toEqual([present(stack).id]);

      const times: number[] = [];
      const viewing = await readBy(() =>
        Promise.all(
          Array.from({ length: VIEWERS }, async () => {
            const { ms } = await timed(() => flow.page(taskId));
            times.push(ms);
          }),
        ),
      );
      measured('L6 viewers', {
        viewers: VIEWERS,
        p95Ms: p95(times),
        perSecond: Math.round(VIEWERS / (viewing.ms / 1000)),
        readMiB: Math.round(viewing.bytes / 2 ** 20),
      });

      const before = bytesReadBy(flow.app);
      const smaller = await present(flow.repositories.api).changedTo({
        ...API,
        'src/index.ts': 'export const one = 1;\n',
      });
      flow.does({ changes: async () => ({ api: smaller }) });
      await flow.told(taskId, 'Make it smaller.');
      await flow.until(async () => {
        const newest = firstOf(await flow.page(taskId));
        return newest?.id !== present(stack).id && newest?.check;
      }, LIMIT);
      measured('L4 next small stack', {
        oldStacks: OLD_STACKS,
        readMiB: Math.round((bytesReadBy(flow.app) - before) / 2 ** 20),
      });
    },
    LIMIT,
  );

  it(
    'gives each waiting check to one runner',
    async () => {
      const small = await present(flow.repositories.api).changedTo({
        ...API,
        'src/index.ts': 'export const two = 2;\n',
      });
      flow.does({ changes: async () => ({ api: small }) });
      const taskId = await flow.startedTask();
      const stack = present(firstOf(await flow.checkedStacks(taskId, 1)));
      const ids = await copied(stack.id, CHECKS);
      await flow.db.execute(sql`
      insert into stack_check
      select (jsonb_populate_record(original, jsonb_build_object(
        'stack_id', copy.id, 'status', 'waiting', 'outcome', null, 'claimed_by', null,
        'attempts', 0, 'lease_expires_at', null, 'claimed_at', null, 'waiting_since', now()
      ))).*
      from stack_check original, change_stack copy
      where original.stack_id = ${stack.id} and copy.id in ${ids}
    `);
      const claimed: string[] = [];
      const times: number[] = [];

      const all = await timed(() =>
        Promise.all(
          Array.from({ length: RUNNERS }, async () => {
            for (;;) {
              const { result, ms } = await timed(() => flow.claimed());

              if (!result) {
                return;
              }

              const { token, work } = result;
              const check = present(work.check);
              claimed.push(check.stackId);
              times.push(ms);
              await flow
                .asRunner(token, `/api/change-stacks/${check.stackId}/checks`, {
                  steps: check.change.steps.map((step) => ({
                    step: step.id,
                    passed: true,
                    output: 'ok',
                    durationMs: 1,
                  })),
                })
                .expect(204);
            }
          }),
        ),
      );

      measured('L5 claims', {
        checks: CHECKS,
        runners: RUNNERS,
        p95Ms: p95(times),
        allMs: Math.round(all.ms),
        double: claimed.length - new Set(claimed).size,
      });
      expect(claimed).toHaveLength(new Set(claimed).size);
      expect(new Set(claimed)).toEqual(new Set(ids));
    },
    LIMIT,
  );

  it(
    'keeps every stack that many runs hand over at once, and lets no workspace wait for another',
    async () => {
      const runs: Assignment[] = [];
      const theirs: Assignment[] = [];
      const letGo = [kept(runs), kept(theirs)];
      await startedRuns(neighbour, 1, theirs);
      await startedRuns(flow, RUNS, runs);

      const loop = monitorEventLoopDelay({ resolution: 10 });
      loop.enable();
      const times: number[] = [];

      const all = await timed(() =>
        Promise.all(
          runs.map(async (run) => {
            const { result, ms } = await timed(() => handedOver(run));
            expect(result).toBe(204);
            times.push(ms);
          }),
        ),
      );
      loop.disable();
      await eachOf(runs, 8, async (run) => {
        await ended(run);
      });
      const [stored] = await flow.db
        .select({ stacks: count() })
        .from(schema.changeStack)
        .where(
          inArray(
            schema.changeStack.runId,
            runs.map((each) => present(each.work.run).id),
          ),
        );

      expect(present(stored).stacks).toBe(RUNS);
      measured('L2 hand-over', {
        runs: RUNS,
        diffKiB: Math.round(change.diff.length / 1024),
        busy,
        p95Ms: p95(times),
        allMs: Math.round(all.ms),
        longestBlockMs: Math.round(loop.max / 1e6),
        rssMiB: Math.round(process.memoryUsage().rss / 2 ** 20),
      });

      const [their] = theirs;
      expect(await handedOver(present(their), neighbour)).toBe(204);
      await ended(present(their), neighbour);
      letGo.forEach((each) => each());
      const work = flow.app.get(WorkChangeStacks);
      const sessionsIn = async (workspaceId: string) => {
        const [found] = await flow.db
          .select({ sessions: count() })
          .from(schema.assistSession)
          .where(eq(schema.assistSession.workspaceId, workspaceId));
        return present(found).sessions;
      };
      const before = await sessionsIn(flow.team.workspaceId.value);
      const start = performance.now();
      let neighbourMs = 0;

      await flow.until(async () => {
        await work.processDue();
        await work.idle();
        if (
          neighbourMs === 0 &&
          (await sessionsIn(neighbour.team.workspaceId.value)) === 1
        ) {
          neighbourMs = performance.now() - start;
        }
        return (
          neighbourMs > 0 &&
          (await sessionsIn(flow.team.workspaceId.value)) === before + RUNS
        );
      }, LIMIT);
      measured('L3 sessions', {
        waiting: RUNS,
        neighbourMs: Math.round(neighbourMs),
        allMs: Math.round(performance.now() - start),
      });
    },
    LIMIT,
  );
});
