import { randomUUID } from 'node:crypto';

import { itemAt } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Files, gitRepository } from './support/git-repository';
import * as schema from './support/schema';
import { type Change, StackFlow } from './support/stack-flow';

const API: Files = {
  'src/queue.ts': 'export const queue = [];\n',
  'src/worker.ts': 'export const pace = 1;\n',
};

const paced = (pace: number): Files => ({
  'src/queue.ts': 'export const queue = [1];\n',
  'src/worker.ts': `export const pace = ${pace};\n`,
});

let flow: StackFlow;

const changed = (pace: number): Promise<Change> =>
  present(flow.repositories.api).changedTo(paced(pace));

const draftKeysOf = async (stackId: string): Promise<string[]> =>
  (await flow.sessionsOf(stackId))
    .map((each) => each.key.replace(`${stackId}:`, ''))
    .sort();

const statesOf = async (taskId: string) =>
  (await flow.stored(taskId)).map(({ state, held }) => ({ state, held }));

const deliveredAgain = async (taskId: string): Promise<void> => {
  const events = await flow.db
    .select({ id: schema.eventOutbox.id, payload: schema.eventOutbox.payload })
    .from(schema.eventOutbox);
  const ofTask = events
    .filter((each) => JSON.stringify(each.payload).includes(taskId))
    .map((each) => each.id);

  expect(ofTask.length).toBeGreaterThan(0);
  await flow.db
    .update(schema.eventDelivery)
    .set({ deliveredAt: null, attempts: 0, dueAt: new Date() })
    .where(
      and(
        inArray(schema.eventDelivery.eventId, ofTask),
        like(schema.eventDelivery.subscriber, 'change-review.%'),
      ),
    );
  await flow.delivered();
};

/** Runs `work` while each event reaches `subscriber` three seconds late. */
const withLate = async (
  subscriber: string,
  work: () => Promise<void>,
): Promise<void> => {
  await flow.db.execute(sql`
    create or replace function late_event() returns trigger language plpgsql as $$
    begin
      if new.subscriber = tg_argv[0] then
        new.due_at := now() + interval '3 seconds';
      end if;
      return new;
    end $$`);
  await flow.db.execute(
    sql.raw(
      `create trigger late_event before insert on event_delivery for each row execute function late_event('${subscriber}')`,
    ),
  );

  try {
    await work();
  } finally {
    await flow.db.execute(sql`drop trigger late_event on event_delivery`);
  }
};

beforeAll(async () => {
  flow = new StackFlow(`owner-${randomUUID().slice(0, 8)}`, {
    api: await gitRepository(API),
  });
  await flow.open();
}, 60_000);

afterAll(async () => {
  await flow.close();
});

describe('a change stack held while its task works', () => {
  it('is drafted when the task stops while the change is still on its way', async () => {
    const change = await changed(2);
    flow.does({ changes: async () => ({ api: change }), endsEarly: true });
    const taskIds: string[] = [];

    for (let each = 0; each < 8; each += 1) {
      taskIds.push(await flow.startedTask());
    }

    await flow.until(async () => {
      const waiting = await flow.db
        .select({ id: schema.task.id })
        .from(schema.task)
        .where(
          and(
            inArray(schema.task.id, taskIds),
            eq(schema.task.awaitedTurnAttempt, 1),
          ),
        );
      return waiting.length === taskIds.length;
    });
    await flow.delivered();

    for (const taskId of taskIds) {
      const stacks = await flow.stored(taskId);
      expect(await flow.checkedStacks(taskId, stacks.length)).not.toEqual([]);
    }
  }, 90_000);

  it('is drafted once when several people open it at the same time while the agent works', async () => {
    const change = await changed(3);
    const opened: number[] = [];
    flow.does({
      changes: async () => ({ api: change }),
      handedOver: async () => {
        await flow.delivered();
        const pages = await Promise.all(
          Array.from({ length: 10 }, () => flow.page(taskId)),
        );
        opened.push(...pages.map((each) => each.length));
      },
    });
    const taskId = await flow.startedTask();

    const [stack] = await flow.checkedStacks(taskId, 1);

    expect(opened).toEqual(Array.from({ length: 10 }, () => 1));
    expect(await draftKeysOf(present(stack).id)).toEqual(['draft:1']);
  }, 60_000);

  it('gives the draft to the newest change when a new run starts before the draft of the last one', async () => {
    const changes = [await changed(4), await changed(5)];
    flow.does({
      changes: async () => ({ api: present(changes.shift()) }),
      handedOver: async () => {
        if (changes.length > 0) {
          await flow.told(taskId, 'Go on with the next part.');
        }
      },
    });
    const taskId = await flow.startedTask();

    await flow.until(async () => {
      const states = await statesOf(taskId);
      return states.length === 2 && states[1]?.state === 'ready';
    });
    await flow.delivered();

    const [first, second] = await flow.stored(taskId);
    expect(first).toMatchObject({ state: 'generating', held: true });
    expect(await draftKeysOf(present(first).id)).toEqual([]);
    expect(await draftKeysOf(present(second).id)).toEqual(['draft:1']);
  }, 60_000);

  it('lets a person open an old stack while the newest one drafts, one session for each', async () => {
    const changes = [await changed(6), await changed(7)];
    flow.does({
      changes: async () => ({ api: present(changes.shift()) }),
      next: () => (changes.length > 0 ? 'polish' : 'review'),
      keeps: () => true,
    });
    const before = flow.kept.length;
    const taskId = await flow.startedTask();
    await flow.until(async () => {
      const newest = itemAt(await flow.stored(taskId), 1);
      return (
        newest &&
        flow.kept.some(
          ({ drafting }) => drafting.key === `${newest.id}:draft:1`,
        )
      );
    });
    const [old, newest] = await flow.stored(taskId);

    await flow.runPage(present(present(old).runId));
    await flow.until(async () => flow.kept.length === before + 2);
    for (const { finish } of flow.kept.slice(before).reverse()) {
      await finish();
    }

    await flow.checkedStacks(taskId, 2);
    for (const stack of [old, newest]) {
      expect(await draftKeysOf(present(stack).id)).toEqual(['draft:1']);
    }
  }, 60_000);

  it('shares one draft with a held stack of the same change, and checks both', async () => {
    const change = await changed(8);
    let runs = 0;
    flow.does({
      changes: async () => {
        runs += 1;
        return { api: change };
      },
      next: () => (runs === 1 ? 'polish' : 'review'),
    });
    const taskId = await flow.startedTask();

    await flow.checkedStacks(taskId, 2);

    const stacks = await flow.stored(taskId);
    const sessions = await Promise.all(
      stacks.map((each) => draftKeysOf(each.id)),
    );
    expect(sessions.flat()).toEqual(['draft:1']);
    expect(
      flow.checked
        .filter(({ check }) => stacks.some((each) => each.id === check.stackId))
        .map(({ check }) => check.stackId)
        .sort(),
    ).toEqual(stacks.map((each) => each.id).sort());
  }, 60_000);

  describe('and shares its change with one that a session drafts', () => {
    const isDue = async (taskId: string): Promise<void> => {
      for (let each = 0; each < 3; each += 1) {
        await flow.waitedOut(taskId);
        await flow.workedOnce();
      }
    };
    const statesWanted = async (taskId: string): Promise<boolean> =>
      (await flow.stored(taskId)).filter((each) => !each.held).length === 2;
    const allReady = async (taskId: string): Promise<void> => {
      await flow.until(async () => {
        await flow.waitedOut(taskId);
        return (await statesOf(taskId)).every((each) => each.state === 'ready');
      });
    };
    const draftsOf = async (taskId: string): Promise<string[][]> =>
      Promise.all(
        (await flow.stored(taskId)).map((each) => draftKeysOf(each.id)),
      );

    /** A person opens the first stack while the agent works, and a second one of the same change follows. */
    const openedWhileWorking = async (pace: number): Promise<string> => {
      const change = await changed(pace);
      let runs = 0;
      flow.does({
        changes: async () => {
          runs += 1;
          return { api: change };
        },
        handedOver: async () => {
          if (runs === 1) {
            await flow.page(taskId);
            await flow.told(taskId, 'Go on.');
          }
        },
        keeps: () => true,
      });
      const before = flow.kept.length;
      const taskId = await flow.startedTask();

      await flow.until(
        async () =>
          (await statesWanted(taskId)) && flow.kept.length === before + 1,
      );
      await isDue(taskId);

      return taskId;
    };

    it('takes the layers of that one, and orders no session', async () => {
      const taskId = await openedWhileWorking(14);
      expect(await draftsOf(taskId)).toEqual([['draft:1'], []]);

      await present(itemAt(flow.kept, flow.kept.length - 1)).finish();
      await allReady(taskId);

      expect(await draftsOf(taskId)).toEqual([['draft:1'], []]);
    }, 60_000);

    it('is drafted itself when that session gives nothing', async () => {
      const taskId = await openedWhileWorking(15);
      flow.does({ submissions: () => [] });
      await present(itemAt(flow.kept, flow.kept.length - 1)).finish();
      flow.does({});
      await allReady(taskId);

      const [, second] = await draftsOf(taskId);
      expect(second).toEqual(['draft:1']);
    }, 60_000);

    it('takes the layers of the newest one when a person opens it, and leaves that one at work', async () => {
      const change = await changed(16);
      let runs = 0;
      flow.does({
        changes: async () => {
          runs += 1;
          return { api: change };
        },
        next: () => (runs === 1 ? 'polish' : 'review'),
        keeps: () => true,
      });
      const before = flow.kept.length;
      const taskId = await flow.startedTask();
      await flow.until(async () => flow.kept.length === before + 1);
      const [old] = await flow.stored(taskId);
      expect(old).toMatchObject({ state: 'generating', held: true });

      await flow.runPage(present(present(old).runId));
      expect(await statesWanted(taskId)).toBe(true);
      await isDue(taskId);
      expect(await draftsOf(taskId)).toEqual([[], ['draft:1']]);

      await present(itemAt(flow.kept, flow.kept.length - 1)).finish();
      await allReady(taskId);
      expect(await draftsOf(taskId)).toEqual([[], ['draft:1']]);
    }, 60_000);
  });

  it('is not drafted, checked or redrafted again when every event of its task arrives a second time', async () => {
    const change = await changed(9);
    flow.does({ changes: async () => ({ api: change }) });
    const taskId = await flow.startedTask();
    const url = await flow.pullRequestOpened(taskId, 'api', 201);
    const [stack] = await flow.checkedStacks(taskId, 1);
    await flow.delivered();

    await deliveredAgain(taskId);
    for (let each = 0; each < 5; each += 1) {
      await flow.workedOnce();
    }

    expect(await statesOf(taskId)).toEqual([{ state: 'ready', held: false }]);
    expect(await draftKeysOf(present(stack).id)).toEqual(['draft:1']);
    expect(
      flow.checked.filter(({ check }) => check.stackId === present(stack).id),
    ).toHaveLength(1);
    expect(flow.commentsOn(url)).toHaveLength(1);
  }, 60_000);

  it('waits for the newest change while the run of the next station is not ordered yet', async () => {
    const changes = [await changed(12), await changed(13)];

    await withLate('work.order-task-run', async () => {
      flow.does({
        changes: async () => ({ api: present(changes.shift()) }),
        next: () => (changes.length > 0 ? 'polish' : 'review'),
      });
      const taskId = await flow.startedTask();

      await flow.until(async () => {
        const states = await statesOf(taskId);
        return states.length === 2 && states[1]?.state === 'ready';
      });
      await flow.delivered();

      const [old, newest] = await flow.stored(taskId);
      expect(old).toMatchObject({ state: 'generating', held: true });
      expect(await draftKeysOf(present(old).id)).toEqual([]);
      expect(await draftKeysOf(present(newest).id)).toEqual(['draft:1']);
    });
  }, 60_000);

  it.each([
    ['change-review.draft-settled-stacks-on-held', 10],
    ['change-review.draft-settled-stacks-on-turn-awaited', 11],
  ])(
    'is drafted when the event that %s hears of arrives late, after the others',
    async (subscriber, pace) => {
      const change = await changed(pace);

      await withLate(subscriber, async () => {
        flow.does({ changes: async () => ({ api: change }) });
        const taskId = await flow.startedTask();
        const [stack] = await flow.checkedStacks(taskId, 1);

        expect(await draftKeysOf(present(stack).id)).toEqual(['draft:1']);
      });
    },
    60_000,
  );
});
