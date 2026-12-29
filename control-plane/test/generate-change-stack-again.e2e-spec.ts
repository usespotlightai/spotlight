import { randomUUID } from 'node:crypto';

import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { MAX_JOB_ATTEMPTS } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { type Files, gitRepository } from './support/git-repository';
import { insertReader } from './support/reader';
import { layered, type Stack, StackFlow } from './support/stack-flow';

const API: Files = {
  'src/queue.ts': 'export const queue = [];\n',
  'src/worker.ts': 'export const pace = 1;\n',
};

const OWN_SESSIONS = Array.from(
  { length: MAX_JOB_ATTEMPTS },
  (_, at) => `draft:${at + 1}`,
);

let flow: StackFlow;
let pace = 1;

const settled = (taskId: string, state: 'ready' | 'failed') =>
  flow.until(async () => {
    await flow.waitedOut(taskId);
    const stack = firstOf(await flow.stored(taskId));

    return stack?.state === state && stack;
    // Up to four sessions one after another, which takes a busy computer longer than the usual limit.
  }, 60_000);

const sessionsOf = async (stackId: string): Promise<string[]> =>
  (await flow.sessionsOf(stackId))
    .map((each) => each.key.replace(`${stackId}:`, ''))
    .sort();

const againPath = (stackId: string): string =>
  `/api/teams/${flow.team.teamId.value}/change-stacks/${stackId}/generate-again`;

const again = (stackId: string) => flow.asOwner('post', againPath(stackId));

const shownOn = async (taskId: string): Promise<Stack> =>
  present(firstOf(await flow.page(taskId)));

const lastCommentOn = (url: string): string | undefined => {
  const comments = flow.commentsOn(url);

  return comments[comments.length - 1];
};

const commentSays = (url: string, text: string) =>
  eventually(async () => {
    await flow.delivered();

    return lastCommentOn(url)?.includes(text) === true;
  });

/** A task whose stack failed after all the sessions Spotlight asks for by itself. */
const failedStack = async (pullRequest: number | null = null) => {
  pace += 1;
  const change = await present(flow.repositories.api).changedTo({
    'src/queue.ts': 'export const queue = [1];\n',
    'src/worker.ts': `export const pace = ${pace};\n`,
  });
  flow.does({ changes: async () => ({ api: change }), submissions: () => [] });
  const taskId = await flow.startedTask();
  const url =
    pullRequest === null
      ? ''
      : await flow.pullRequestOpened(taskId, 'api', pullRequest);
  const { id } = await settled(taskId, 'failed');

  expect(await sessionsOf(id)).toEqual(OWN_SESSIONS);

  return { taskId, id, url };
};

/** Looks at the stack often enough for a retry to be asked for, if there were one. */
const lookedAgain = async (taskId: string): Promise<void> => {
  for (let each = 0; each < 3; each += 1) {
    await flow.waitedOut(taskId);
    await flow.workedOnce();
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

describe('a failed change stack that a person generates again', () => {
  it('is drafted in one new session, and the pull request says first that it failed and then what it holds', async () => {
    const { taskId, id, url } = await failedStack(301);
    await commentSays(url, 'couldn’t generate the change stack');
    expect(lastCommentOn(url)).toContain(`/tasks/${taskId}/changes`);
    expect(await shownOn(taskId)).toMatchObject({
      state: 'failed',
      canGenerateAgain: true,
    });

    const kept = flow.kept.length;
    flow.does({ keeps: () => true });
    expect(bodyOf<Stack>(await again(id).expect(200))).toMatchObject({
      id,
      state: 'generating',
      failure: null,
      canGenerateAgain: false,
    });
    await flow.until(async () => flow.kept.length > kept);
    await flow.delivered();
    expect((await shownOn(taskId)).awaitingDraftSince).not.toBeNull();
    expect(lastCommentOn(url)).toContain('couldn’t generate');

    await present(flow.kept[kept]).finish();
    await settled(taskId, 'ready');

    expect(await sessionsOf(id)).toEqual([...OWN_SESSIONS, 'draft:5']);
    await commentSays(url, 'Change src/queue.ts');
    expect(lastCommentOn(url)).not.toContain('couldn’t generate');
    expect(flow.commentsOn(url)).toHaveLength(1);
    await again(id).expect(409);
  }, 120_000);

  it('fails again after that one session, and can be asked for once more', async () => {
    const { taskId, id } = await failedStack();

    await again(id).expect(200);
    await settled(taskId, 'failed');
    await lookedAgain(taskId);
    expect(await sessionsOf(id)).toEqual([...OWN_SESSIONS, 'draft:5']);
    expect((await shownOn(taskId)).canGenerateAgain).toBe(true);

    flow.does({ draft: ({ hunks }) => layered(hunks.slice(0, 1)) });
    await again(id).expect(200);
    expect(await settled(taskId, 'failed')).toMatchObject({
      failure: 'broke-rules',
    });
    await lookedAgain(taskId);
    expect(await sessionsOf(id)).toEqual([
      ...OWN_SESSIONS,
      'draft:5',
      'draft:6',
    ]);
  }, 120_000);

  it('costs one session when several people ask at once, and tells the others that it generates', async () => {
    const { taskId, id } = await failedStack();
    flow.does({});

    const answers = await Promise.all(
      Array.from({ length: 5 }, () => again(id)),
    );

    expect(answers.filter((each) => each.status === 200)).toHaveLength(1);
    expect(
      answers
        .filter((each) => each.status === 409)
        .map((each) => bodyOf<{ message: string }>(each).message),
    ).toEqual(
      Array.from(
        { length: 4 },
        () => 'Spotlight is already generating this change stack.',
      ),
    );
    await settled(taskId, 'ready');
    expect(await sessionsOf(id)).toEqual([...OWN_SESSIONS, 'draft:5']);
  }, 120_000);

  it('is refused to who only reads the team, who sees no button', async () => {
    const { taskId, id } = await failedStack();
    const reader = await insertReader(flow.db, flow.team.workspaceId);
    const { stacks } = bodyOf<{ stacks: Stack[] }>(
      await served(flow.app)
        .get(
          `/api/teams/${flow.team.teamId.value}/tasks/${taskId}/change-stacks`,
        )
        .set(TEST_USER_HEADER, reader)
        .expect(200),
    );

    expect(stacks).toMatchObject([{ id, canGenerateAgain: false }]);
    await served(flow.app)
      .post(againPath(id))
      .set(TEST_USER_HEADER, reader)
      .expect(403);
    await flow.workedOnce();
    expect(await sessionsOf(id)).toEqual(OWN_SESSIONS);
  }, 120_000);
});
