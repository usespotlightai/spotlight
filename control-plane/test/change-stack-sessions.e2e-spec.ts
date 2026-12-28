import { randomUUID } from 'node:crypto';

import { WakeSessionWaits } from '@change-review/application/services/wake-session-waits.service';
import { WorkChangeStacks } from '@change-review/application/services/work-change-stacks.service';
import type { NewestChangeStackResponseDto } from '@change-review/presentation/http/dto/change-stack.response.dto';
import { ProvisionWork } from '@runs/application/services/provision-work.service';
import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bodyOf } from './support/body';
import { type Files, gitRepository } from './support/git-repository';
import * as schema from './support/schema';
import {
  type Drafting,
  type Hands,
  layered,
  StackFlow,
} from './support/stack-flow';

const API: Files = {
  'src/queue.ts': 'export const queue = [];\n',
  'src/worker.ts': 'export const pace = 1;\n',
};

let pace = 1;

const opened = async (
  open: (flow: StackFlow) => Promise<void>,
): Promise<StackFlow> => {
  const flow = new StackFlow(`owner-${randomUUID().slice(0, 8)}`, {
    api: await gitRepository(API),
  });
  await open(flow);
  return flow;
};

const started = async (
  flow: StackFlow,
  hands: Partial<Hands>,
): Promise<string> => {
  pace += 1;
  const change = await present(flow.repositories.api).changedTo({
    'src/queue.ts': 'export const queue = [1];\n',
    'src/worker.ts': `export const pace = ${pace};\n`,
  });
  flow.does({ changes: async () => ({ api: change }), ...hands });

  return flow.startedTask();
};

const onlyStackOf = async (flow: StackFlow, taskId: string) =>
  present(firstOf(await flow.stored(taskId)));

const keysOf = async (flow: StackFlow, stackId: string): Promise<string[]> =>
  (await flow.sessionsOf(stackId))
    .map((each) => each.key.replace(`${stackId}:`, ''))
    .sort();

const settled = (flow: StackFlow, taskId: string, state: 'ready' | 'failed') =>
  flow.until(async () => {
    await flow.waitedOut(taskId);
    const stack = firstOf(await flow.stored(taskId));
    return stack?.state === state && stack;
  });

const attemptOf = ({ key }: Drafting): number =>
  Number(key.slice(key.lastIndexOf(':') + 1));

const twice = ({ hunks }: Drafting): unknown =>
  layered(hunks, [['src/queue.ts', 'src/worker.ts'], ['src/queue.ts']]);

describe('the session that drafts a change stack', () => {
  let flow: StackFlow;

  beforeAll(async () => {
    flow = await opened((each) => each.open());
  }, 60_000);

  afterAll(async () => {
    await flow.close();
  });

  it('may mend a result of the wrong shape and submit it again', async () => {
    const taskId = await started(flow, {
      submissions: ({ hunks }) => [
        'not a stack',
        { cohorts: 7 },
        layered(hunks),
      ],
    });

    const { id } = await settled(flow, taskId, 'ready');

    expect(
      flow.submitted
        .filter((each) => each.key.startsWith(id))
        .map((each) => each.status === 200),
    ).toEqual([false, false, true]);
    expect(await keysOf(flow, id)).toEqual(['draft:1']);
  }, 60_000);

  it.each([
    [
      'names a hunk the change does not have',
      ({ hunks }: Drafting) =>
        layered([...hunks, { id: 'h99', path: 'src/queue.ts' }]),
    ],
    ['places a hunk twice', twice],
    ['leaves a hunk out', ({ hunks }: Drafting) => layered(hunks.slice(0, 1))],
    ['has no cohorts', () => ({ cohorts: [] })],
  ])(
    'gets another round when its stack %s, and is told why',
    async (_, bad) => {
      const taskId = await started(flow, {
        draft: (drafting) =>
          attemptOf(drafting) === 1 ? bad(drafting) : layered(drafting.hunks),
      });

      const { id } = await settled(flow, taskId, 'ready');

      expect(await keysOf(flow, id)).toEqual(['draft:1', 'draft:2']);
      expect(
        flow.drafted.find((each) => each.key === `${id}:draft:2`)?.files[
          'problems.md'
        ],
      ).toMatch(/\w/);
    },
    60_000,
  );

  it('gets another round when it ended with no result, and a late result of the first round changes nothing', async () => {
    const taskId = await started(flow, {
      submissions: (drafting) =>
        attemptOf(drafting) === 1 ? [] : [layered(drafting.hunks)],
    });

    const { id, cohorts } = await settled(flow, taskId, 'ready');

    expect(await keysOf(flow, id)).toEqual(['draft:1', 'draft:2']);
    await flow.workedOnce();
    expect((await onlyStackOf(flow, taskId)).cohorts).toEqual(cohorts);
  }, 60_000);

  it('makes a ready stack when only its fourth round keeps the rules', async () => {
    const taskId = await started(flow, {
      draft: (drafting) =>
        attemptOf(drafting) < 4 ? twice(drafting) : layered(drafting.hunks),
    });

    const { id } = await settled(flow, taskId, 'ready');

    expect(await keysOf(flow, id)).toEqual([
      'draft:1',
      'draft:2',
      'draft:3',
      'draft:4',
    ]);
  }, 60_000);

  it('says on both pages that it waits for a runner, nothing while it is drafted, and when it is tried again', async () => {
    const taskId = await started(flow, {
      keeps: (drafting) => attemptOf(drafting) === 1,
      draft: (drafting) =>
        attemptOf(drafting) === 1 ? twice(drafting) : layered(drafting.hunks),
    });
    const waitsFor = async () => {
      const { waitsFor: said } = present(firstOf(await flow.page(taskId)));
      const { latest } = bodyOf<NewestChangeStackResponseDto>(
        await flow
          .asOwner(
            'get',
            `/api/teams/${flow.team.teamId.value}/tasks/${taskId}/change-stack`,
          )
          .expect(200),
      );

      expect(present(latest).waitsFor).toEqual(said);
      return said;
    };
    const looked = async () => {
      await flow.delivered();
      await flow.app.get(WorkChangeStacks).processDue();
      await flow.app.get(WorkChangeStacks).idle();
      await flow.delivered();
    };
    const kept = flow.kept.length;

    await flow.until(async () => (await flow.stored(taskId)).length > 0);
    await flow.page(taskId);
    await looked();
    expect(await keysOf(flow, (await onlyStackOf(flow, taskId)).id)).toEqual([
      'draft:1',
    ]);
    await flow.app.get(ProvisionWork).due();
    expect(await waitsFor()).toMatchObject({
      reason: 'hosts-pull',
      until: null,
    });

    await flow.until(async () => flow.kept.length > kept);
    expect(await waitsFor()).toBeNull();

    await present(flow.kept[kept]).finish();
    await looked();
    expect(await waitsFor()).toEqual({
      reason: 'next-try',
      until: (await onlyStackOf(flow, taskId)).jobDueAt?.toISOString(),
      stopsAt: null,
      quiet: null,
      image: null,
      harness: null,
    });

    const { id } = await settled(flow, taskId, 'ready');
    expect(await waitsFor()).toBeNull();
    expect(await keysOf(flow, id)).toEqual(['draft:1', 'draft:2']);
  }, 60_000);

  it('ends in a failed stack with a reason when all four rounds break the rules', async () => {
    const taskId = await started(flow, { draft: twice });

    const { id, runId } = await settled(flow, taskId, 'failed');
    for (let each = 0; each < 3; each += 1) {
      await flow.waitedOut(taskId);
      await flow.workedOnce();
    }

    expect(await keysOf(flow, id)).toHaveLength(4);
    expect(await flow.runPage(present(runId))).toMatchObject([
      { state: 'failed', failure: expect.stringMatching(/\w/) as unknown },
    ]);
  }, 60_000);

  it('ends in a failed stack after a day with no answer, and an answer after that changes nothing', async () => {
    const taskId = await started(flow, { keeps: () => true });
    const before = flow.kept.length;
    await flow.until(async () => flow.kept.length > before);
    const { id } = await onlyStackOf(flow, taskId);
    await flow.db
      .update(schema.changeStack)
      .set({ waitingSince: new Date(Date.now() - 25 * 60 * 60_000) })
      .where(eq(schema.changeStack.id, id));

    await settled(flow, taskId, 'failed');
    await present(flow.kept[before]).finish();
    await flow.delivered();
    await flow.workedOnce();

    expect(await onlyStackOf(flow, taskId)).toMatchObject({ state: 'failed' });
    expect(await keysOf(flow, id)).toEqual(['draft:1']);
  }, 60_000);

  it('may end after its task is deleted, and leaves no stack behind', async () => {
    const taskId = await started(flow, { keeps: () => true });
    const before = flow.kept.length;
    await flow.until(async () => flow.kept.length > before);

    await flow
      .asOwner('delete', `/api/teams/${flow.team.teamId.value}/tasks/${taskId}`)
      .expect(204);
    await flow.delivered();
    await present(flow.kept[before]).finish();
    await flow.delivered();
    await flow.workedOnce();

    expect(await flow.stored(taskId)).toEqual([]);
    expect(flow.submitted.filter((each) => each.status >= 500)).toEqual([]);
  }, 60_000);
});

describe('a session whose end nobody hears of', () => {
  let flow: StackFlow;

  beforeAll(async () => {
    flow = await opened((each) =>
      each.open((module) =>
        module
          .overrideProvider(WakeSessionWaits)
          .useValue({ settled: async () => {} }),
      ),
    );
  }, 60_000);

  afterAll(async () => {
    await flow.close();
  });

  it('is looked at again within a minute, in the same round', async () => {
    const taskId = await started(flow, {});
    await flow.until(async () => flow.submitted.length === 1);
    await flow.delivered();
    await flow.workedOnce();
    const waiting = await onlyStackOf(flow, taskId);

    expect(waiting.state).toBe('generating');
    expect(
      present(waiting.jobDueAt).getTime() - Date.now(),
    ).toBeLessThanOrEqual(60_000);

    const { id } = await settled(flow, taskId, 'ready');
    expect(await keysOf(flow, id)).toEqual(['draft:1']);
  }, 60_000);
});
