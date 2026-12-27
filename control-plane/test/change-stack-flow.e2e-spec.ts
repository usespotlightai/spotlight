import { randomUUID } from 'node:crypto';

import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { served } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import {
  type Files,
  type GitChange,
  gitRepository,
} from './support/git-repository';
import * as schema from './support/schema';
import {
  layered,
  questionOn,
  type Stack,
  StackFlow,
} from './support/stack-flow';

const limits = (workers: number, name = 'pool'): string =>
  `name: ${name}\nworkers: ${workers}\n`;

const API: Files = {
  'src/queue.ts': 'export const queue = [];\n',
  'src/worker.ts': 'export const pace = 1;\n',
  'limits.yml': limits(1),
  'package-lock.json': '{"lockfileVersion": 3}\n',
};

const WEB: Files = { 'src/page.ts': 'export const page = 1;\n' };

const DRAINED: Files = {
  ...API,
  'src/queue.ts': 'export const queue = [1];\n',
  'src/worker.ts': 'export const pace = 2;\n',
  'limits.yml': limits(4),
};

const HEAD = 'c'.repeat(40);

let flow: StackFlow;

const changed = (files: Files, repository = 'api'): Promise<GitChange> =>
  present(flow.repositories[repository]).changedTo(files);

const layersOf = (stack: Stack) =>
  stack.cohorts.flatMap((cohort) => cohort.layers);

const layerOn = (stack: Stack, path: string) =>
  present(layersOf(stack).find((each) => each.title === `Change ${path}`));

const lastOf = <T>(items: readonly T[]): T | undefined =>
  items[items.length - 1];

const only = <T>(items: readonly T[]): T => {
  expect(items).toHaveLength(1);
  return present(firstOf(items));
};

const placed = (stack: Stack): string[] =>
  layersOf(stack)
    .flatMap((layer) => layer.hunks.map((each) => each.hunk))
    .sort();

const hunksOf = (stack: Stack): string[] =>
  stack.files.flatMap((file) => file.hunks.map((each) => each.id)).sort();

const drainedStack = async (): Promise<{ taskId: string; stack: Stack }> => {
  const change = await changed(DRAINED);
  flow.does({ changes: async () => ({ api: change }) });
  const taskId = await flow.startedTask();

  return { taskId, stack: only(await flow.checkedStacks(taskId, 1)) };
};

const reviewedAgain = async (taskId: string, files: Files): Promise<Stack> => {
  const change = await changed(files);
  flow.does({ ...flow.hands, changes: async () => ({ api: change }) });
  await flow.told(taskId, 'Please look again.');

  return only(await flow.checkedStacks(taskId, 2));
};

beforeAll(async () => {
  flow = new StackFlow(`owner-${randomUUID().slice(0, 8)}`, {
    api: await gitRepository(API),
    web: await gitRepository(WEB),
  });
  await flow.open();
}, 60_000);

afterAll(async () => {
  await flow.close();
});

describe('the change stack of a run, from its diff to its checked layers', () => {
  it('waits while the run works, is drafted once the task waits for a person, and is checked layer by layer', async () => {
    const change = await changed(DRAINED);
    const whileWorking: unknown[] = [];
    flow.does({
      changes: async () => ({ api: change }),
      handedOver: async () => {
        await flow.delivered();
        const held = only(await flow.stored(taskId));
        whileWorking.push(
          held.state,
          held.held,
          await flow.sessionsOf(held.id),
        );
      },
    });
    const taskId = await flow.startedTask();
    const number = 101;
    const url = await flow.pullRequestOpened(taskId, 'api', number);

    const stack = only(await flow.checkedStacks(taskId, 1));

    expect(whileWorking).toEqual(['generating', true, []]);
    expect(await flow.sessionsOf(stack.id)).toEqual([
      { key: `${stack.id}:draft:1` },
    ]);
    expect(placed(stack)).toEqual(hunksOf(stack));
    expect(stack.files.map((file) => file.path).sort()).toEqual([
      'limits.yml',
      'src/queue.ts',
      'src/worker.ts',
    ]);
    expect(stack.check?.status).toBe('checked');
    expect(stack.check?.whole?.passed).toBe(true);

    const { check, trees } = present(
      flow.checked.find((each) => each.check.stackId === stack.id),
    );

    expect(check).toMatchObject({
      repository: 'api',
      base: change.base,
      setup: 'npm ci',
      command: 'npm test',
    });
    expect(trees.whole).toBe(change.tree);
    expect(stack.check?.layers.map((each) => each.passed)).toEqual([
      true,
      true,
      true,
    ]);
    await eventually(async () => {
      await flow.delivered();
      return lastOf(flow.commentsOn(url))?.includes('Change src/queue.ts');
    });
    expect(flow.commentsOn(url)).toHaveLength(1);
  }, 60_000);

  it('checks a binary file it has the content of, and names one it does not', async () => {
    const logo = { ...DRAINED, 'logo.png': 'PNG\0\u0001' };
    const whole = await changed(logo);
    const withoutContent = {
      ...whole,
      diff: whole.diff.replace(
        /GIT binary patch\n[\s\S]*?(?=diff --git|$)/,
        'Binary files /dev/null and b/logo.png differ\n',
      ),
    };
    const checkOf = async (change: GitChange) => {
      flow.does({ changes: async () => ({ api: change }) });
      const stacks = await flow.checkedStacks(await flow.startedTask(), 1);
      return only(stacks).check;
    };

    expect(await checkOf(whole)).toMatchObject({
      status: 'checked',
      reason: null,
    });
    const named = await checkOf(withoutContent);
    expect(named?.status).toBe('checked');
    expect(named?.reason).toContain('logo.png');
  }, 60_000);

  it('makes one stack for each repository, each with its own check and its own comment', async () => {
    const api = await changed(DRAINED);
    const web = await changed(
      { 'src/page.ts': 'export const page = 2;\n' },
      'web',
    );
    flow.does({ changes: async () => ({ api, web }) });
    const taskId = await flow.startedTask();
    const urls = [
      await flow.pullRequestOpened(taskId, 'api', 102),
      await flow.pullRequestOpened(taskId, 'web', 103),
    ];

    const stacks = await flow.checkedStacks(taskId, 2);

    expect(new Set(stacks.map((each) => each.repository))).toEqual(
      new Set(['api', 'web']),
    );
    for (const [repository, tree] of [
      ['api', api.tree],
      ['web', web.tree],
    ]) {
      const stack = present(
        stacks.find((each) => each.repository === repository),
      );

      expect(
        flow.checked.find((each) => each.check.stackId === stack.id)?.trees
          .whole,
      ).toBe(tree);
      expect(stack.check?.whole?.passed).toBe(true);
    }
    await eventually(async () => {
      await flow.delivered();
      return urls.every((url) => flow.commentsOn(url).length > 0);
    });
    expect(lastOf(flow.commentsOn(urls[0] ?? ''))).toContain('queue.ts');
    expect(lastOf(flow.commentsOn(urls[1] ?? ''))).toContain('page.ts');
  }, 60_000);

  it('drafts from no session when the change holds only a lockfile', async () => {
    const change = await changed({
      ...API,
      'package-lock.json': '{"lockfileVersion": 4}\n',
    });
    flow.does({ changes: async () => ({ api: change }) });
    const taskId = await flow.startedTask();

    const stack = only(await flow.checkedStacks(taskId, 1));

    expect(stack.state).toBe('ready');
    expect(placed(stack)).toEqual(hunksOf(stack));
    expect(await flow.sessionsOf(stack.id)).toEqual([]);
  }, 60_000);
});

describe('the change stack of a run that a person sent on again', () => {
  it('follows the stack before it: unchanged layers keep their words and the changed layer is marked', async () => {
    const { taskId, stack: before } = await drainedStack();

    const after = await reviewedAgain(taskId, {
      ...DRAINED,
      'src/worker.ts': 'export const pace = 3;\n',
    });

    expect(after.id).not.toBe(before.id);
    expect(
      Object.fromEntries(
        layersOf(after).map((each) => [each.title, each.revision?.status]),
      ),
    ).toEqual({
      'Change src/queue.ts': 'unchanged',
      'Change src/worker.ts': 'modified',
      'Change limits.yml': 'unchanged',
    });
    expect(layerOn(after, 'src/queue.ts')).toMatchObject({
      summary: layerOn(before, 'src/queue.ts').summary,
      questions: [{ question: questionOn('src/queue.ts') }],
    });
    expect(
      flow.drafted.find((each) => each.key.startsWith(after.id))?.files[
        'previous-stack.md'
      ],
    ).toContain('Change src/queue.ts');
  }, 90_000);

  it('takes the layers of the stack before it with no session when the change is the same', async () => {
    const { taskId, stack: before } = await drainedStack();

    const after = await reviewedAgain(taskId, DRAINED);

    expect(after.id).not.toBe(before.id);
    expect(layersOf(after).map((each) => each.title)).toEqual(
      layersOf(before).map((each) => each.title),
    );
    expect(await flow.sessionsOf(after.id)).toEqual([]);
  }, 90_000);

  it('keeps the answer to a question asked again with the same expected answer, and marks it outdated when that changed', async () => {
    const { taskId, stack: before } = await drainedStack();

    for (const path of ['src/queue.ts', 'src/worker.ts']) {
      const question = present(firstOf(layerOn(before, path).questions));
      await flow
        .asOwner(
          'post',
          `/api/teams/${flow.team.teamId.value}/change-stacks/${before.id}/questions/${question.id}/answers`,
        )
        .send({ reply: 'Its reader.' })
        .expect(201);
    }
    await flow.until(async () =>
      (await flow.page(taskId)).every((stack) =>
        ['src/queue.ts', 'src/worker.ts'].every(
          (path) =>
            firstOf(layerOn(stack, path).questions)?.answered?.grading ===
            'graded',
        ),
      ),
    );
    flow.does({
      ...flow.hands,
      draft: ({ hunks }): unknown =>
        JSON.parse(
          JSON.stringify(layered(hunks)).replace(
            'Whatever reads src/worker.ts.',
            'Every caller that paces itself.',
          ),
        ),
    });

    const after = await reviewedAgain(taskId, {
      ...DRAINED,
      'src/worker.ts': 'export const pace = 3;\n',
    });

    expect(
      firstOf(layerOn(after, 'src/queue.ts').questions)?.answered,
    ).toMatchObject({
      reply: 'Its reader.',
      verdict: 'right',
      outdated: false,
    });
    expect(
      firstOf(layerOn(after, 'src/worker.ts').questions)?.answered,
    ).toMatchObject({ reply: 'Its reader.', expected: null, outdated: true });
  }, 90_000);
});

describe('the change stack of a push to the pull request', () => {
  it('replaces the stack of the run, and names the person and the commit', async () => {
    const { taskId, stack: ofRun } = await drainedStack();
    await flow.pullRequestOpened(taskId, 'api', 104);
    await flow.delivered();
    const change = await changed({
      ...DRAINED,
      'src/worker.ts': 'export const pace = 5;\n',
    });
    flow.does({
      pushed: async (work) => {
        expect(work).toMatchObject({
          repository: 'api',
          baseTip: change.base,
          head: HEAD,
        });
        return change;
      },
    });

    await flow.pushed('api', 104, {
      head: HEAD,
      baseTip: change.base,
      by: 'grace',
    });
    const stack = only(await flow.checkedStacks(taskId, 2));

    expect(stack.id).not.toBe(ofRun.id);
    expect(stack.runId).toBeNull();
    expect(stack.push).toEqual({ head: HEAD, pushedBy: 'grace' });
    expect(layerOn(stack, 'src/worker.ts').revision?.status).toBe('modified');
  }, 90_000);
});

describe('a layer that fails its check', () => {
  const workersMatch = (files: Files): boolean =>
    files['src/worker.ts'] === API['src/worker.ts'] ||
    files['limits.yml'] !== API['limits.yml'];

  const failing = async (mended: boolean) => {
    const change = await changed({
      ...API,
      'src/worker.ts': 'export const pace = 2;\n',
      'limits.yml': limits(4),
    });
    flow.does({
      changes: async () => ({ api: change }),
      draft: ({ hunks, files }) =>
        layered(
          hunks,
          mended && 'redraft.md' in files
            ? [['limits.yml'], ['src/worker.ts']]
            : [['src/worker.ts'], ['limits.yml']],
        ),
      passes: workersMatch,
    });
    const taskId = await flow.startedTask();
    const stack = only(await flow.checkedStacks(taskId, 1));

    return {
      stack,
      sessions: (await flow.sessionsOf(stack.id)).map((each) =>
        each.key.replace(`${stack.id}:`, ''),
      ),
      checks: flow.checked.filter((each) => each.check.stackId === stack.id)
        .length,
    };
  };

  it('is drafted once more, checked once more, and then passes', async () => {
    const { stack, sessions, checks } = await failing(true);

    expect(layersOf(stack).map((each) => each.title)).toEqual([
      'Change limits.yml',
      'Change src/worker.ts',
    ]);
    expect(sessions.sort()).toEqual(['draft:1', 'redraft:first:1']);
    expect(checks).toBe(2);
    expect(stack.check?.layers.every((each) => each.passed)).toBe(true);
  }, 90_000);

  it('stays failed when the second draft does not mend it, with no third draft', async () => {
    const { stack, sessions, checks } = await failing(false);

    expect(sessions.sort()).toEqual(['draft:1', 'redraft:first:1']);
    expect(checks).toBe(2);
    expect(stack.state).toBe('ready');
    expect(stack.check?.whole?.passed).toBe(true);
    expect(stack.check?.layers.map((each) => each.passed)).toContain(false);
  }, 90_000);
});

describe('the change stack of a public repository', () => {
  it('is shown to an anonymous visitor without private data, and a visit drafts nothing', async () => {
    const { taskId, stack } = await drainedStack();
    const change = await changed({ ...DRAINED, 'limits.yml': limits(9) });
    await flow.db.insert(schema.repositoryVisibility).values({
      owner: flow.owner.toLowerCase(),
      name: 'api',
      visibility: 'public',
      checkedAt: new Date(),
    });
    const visited = async () =>
      only(
        bodyOf<{ stacks: Stack[] }>(
          await served(flow.app)
            .get(`/api/public/tasks/${taskId}/change-stacks`)
            .expect(200),
        ).stacks,
      );

    const shown = await visited();
    expect(shown.cohorts.map((each) => each.title)).toEqual(
      stack.cohorts.map((each) => each.title),
    );
    expect(JSON.stringify(shown)).not.toContain('Whatever reads');

    const duringRun: unknown[] = [];
    flow.does({
      changes: async () => ({ api: change }),
      handedOver: async () => {
        await visited();
        await flow.delivered();
        const newest = present(lastOf(await flow.stored(taskId)));
        duringRun.push(newest.held, await flow.sessionsOf(newest.id));
      },
    });
    await flow.told(taskId, 'Please look again.');
    await flow.checkedStacks(taskId, 2);

    expect(duringRun).toEqual([true, []]);
  }, 90_000);
});
