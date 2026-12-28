import {
  API,
  BASE,
  laterPushes,
  pushOf,
} from '@work/application/services/later-push-hook.fake-spec';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { FilesOfPush } from '@work/domain/value-objects/files-of-push.vo';
import { PullRequestBeingOpened } from '@work/domain/value-objects/pull-request-being-opened.vo';
import { describe, expect, it } from 'vitest';

const PUSH = pushOf('fix/queue');
const REF = 'refs/heads/fix/queue';
const URL = 'https://github.com/acme/api/pull/7';
const BLOCKED =
  'A hook blocked this push. Nothing was pushed, and the pull request is unchanged. A DBA must look.';

const listed = (
  files: Partial<Parameters<typeof FilesOfPush.listed>[0]>,
  ref = REF,
) =>
  new Map([
    [
      ref,
      FilesOfPush.listed({
        files: ['src/a.ts'],
        adds: true,
        complete: true,
        ...files,
      }),
    ],
  ]);

const denial = { denial: 'A DBA must look.', afterFailure: false };

describe('a push to a branch with an open pull request', () => {
  it('has the runner list the files against the tip of the base branch', async () => {
    const { hook } = laterPushes();

    expect(await hook.wanted(PUSH)).toEqual([{ ref: REF, base: BASE }]);
  });

  it('compares with the default branch when GitHub names no base', async () => {
    const { hook, state } = laterPushes();
    state.base = null;

    expect(await hook.wanted(PUSH)).toEqual([{ ref: REF, base: BASE }]);
  });

  it('asks the hooks with every file, the pull request and the run, and goes on when they allow it', async () => {
    const { hook, asked, views } = laterPushes();

    await hook.told(PUSH, listed({ files: ['db/1.sql', 'src/a.ts'] }));

    expect(asked).toEqual([
      {
        on: 'pull-request.opening',
        pullRequest: URL,
        repository: 'acme/api',
        branch: 'fix/queue',
        title: 'Fix the queue',
        changed: ['db/1.sql', 'src/a.ts'],
        changedComplete: true,
        until: new Date('2026-12-28T09:01:00.000Z'),
      },
    ]);
    expect(views).toEqual(['run_1']);
    expect(await hook.refusal(PUSH)).toBeNull();
    expect(asked).toHaveLength(1);
  });

  it('is refused when a hook denies it', async () => {
    const { hook, state } = laterPushes();
    state.says = () => denial;

    await hook.told(PUSH, listed({}));

    expect(await hook.refusal(PUSH)).toBe(BLOCKED);
  });

  it('asks no hook when it adds no file to the pull request', async () => {
    const { hook, asked } = laterPushes();

    await hook.told(PUSH, listed({ adds: false }));

    expect(await hook.refusal(PUSH)).toBeNull();
    expect(asked).toEqual([]);
  });

  it('asks the hooks with incomplete files when not all could be read', async () => {
    const { hook, asked } = laterPushes();

    await hook.told(PUSH, listed({ adds: false, complete: false }));

    expect(asked).toMatchObject([{ changedComplete: false }]);
  });

  it('asks the hooks without files when the runner sent no list', async () => {
    const { hook, asked, state } = laterPushes();
    state.says = () => denial;

    expect(await hook.refusal(PUSH)).toBe(BLOCKED);
    expect(asked).toMatchObject([{ changed: [], changedComplete: false }]);
  });

  it('wants no list when GitHub does not say what the base is, so the hooks are asked without one', async () => {
    const { hook, asked, state } = laterPushes();
    state.isGitHubDown = true;

    expect(await hook.wanted(PUSH)).toEqual([]);
    await hook.refusal(PUSH);
    expect(asked).toMatchObject([{ changedComplete: false }]);
  });

  it.each([['allowed'], ['denied']] as const)(
    'is answered as before when it comes again within ten minutes: %s',
    async (kind) => {
      const { hook, asked, state } = laterPushes();
      state.says = () =>
        kind === 'denied' ? denial : { denial: null, afterFailure: false };
      const expected = kind === 'denied' ? BLOCKED : null;

      await hook.told(PUSH, listed({}));
      expect(await hook.refusal(PUSH)).toBe(expected);
      expect(await hook.wanted(PUSH)).toEqual([]);
      expect(await hook.refusal(PUSH)).toBe(expected);
      expect(asked).toHaveLength(1);

      state.now = new Date(state.now.getTime() + 10 * 60_000);
      expect(await hook.wanted(PUSH)).toHaveLength(1);
    },
  );

  it('is asked about again once a hook of the team changed', async () => {
    const { hook, asked, state } = laterPushes();
    await hook.told(PUSH, listed({}));
    state.hooks = 'hook_1@2';

    expect(await hook.wanted(PUSH)).toHaveLength(1);
    await hook.refusal(PUSH);
    expect(asked).toHaveLength(2);
  });

  it('keeps an answer after a failure for the push that waits for it, and for no later one', async () => {
    const { hook, asked, state } = laterPushes();
    state.says = () => ({ denial: 'The hook failed.', afterFailure: true });
    await hook.told(PUSH, listed({}));

    expect(await hook.refusal(PUSH)).toContain('The hook failed.');
    expect(asked).toHaveLength(1);

    state.says = () => ({ denial: null, afterFailure: false });
    expect(await hook.wanted(PUSH)).toHaveLength(1);
    await hook.told(PUSH, listed({}));
    expect(await hook.refusal(PUSH)).toBeNull();
    expect(asked).toHaveLength(2);
  });

  it('asks again when the push comes back without a list after a hook failed', async () => {
    const { hook, asked, state } = laterPushes();
    state.says = () => ({ denial: 'The hook failed.', afterFailure: true });
    await hook.told(PUSH, listed({}));
    await hook.refusal(PUSH);
    state.says = () => ({ denial: null, afterFailure: false });

    expect(await hook.refusal(PUSH)).toBeNull();
    expect(asked).toHaveLength(2);
  });

  it('wants the list again when a hook failed and the push itself never came', async () => {
    const { hook, state } = laterPushes();
    state.says = () => ({ denial: 'The hook failed.', afterFailure: true });
    await hook.told(PUSH, listed({}));

    expect(await hook.wanted(PUSH)).toHaveLength(1);
  });

  it('is refused whole when a hook denies one of its branches, and the hooks share a minute', async () => {
    const { hook, asked, state } = laterPushes();
    const push = pushOf('fix/one', 'fix/two', 'fix/three');
    state.says = ({ branch }) => {
      state.now = new Date(state.now.getTime() + 20_000);
      return branch === 'fix/two'
        ? denial
        : { denial: null, afterFailure: false };
    };

    await hook.told(
      push,
      new Map([
        ...listed({}, 'refs/heads/fix/one'),
        ...listed({}, 'refs/heads/fix/two'),
        ...listed({}, 'refs/heads/fix/three'),
      ]),
    );

    expect(await hook.refusal(push)).toBe(BLOCKED);
    expect(asked.map(({ branch }) => branch)).toEqual(['fix/one', 'fix/two']);
    expect(new Set(asked.map(({ until }) => until.getTime())).size).toBe(1);
  });

  it.each([
    [
      'no pull request is open',
      (state: ReturnType<typeof laterPushes>['state']) => {
        state.isOpen = false;
      },
    ],
    [
      'no hook of the team listens',
      (state: ReturnType<typeof laterPushes>['state']) => {
        state.hooks = null;
      },
    ],
  ])('goes on without a word when %s', async (_when, given) => {
    const { hook, state, asked, views } = laterPushes();
    given(state);

    expect(await hook.wanted(PUSH)).toEqual([]);
    expect(await hook.refusal(PUSH)).toBeNull();
    expect(asked).toEqual([]);
    expect(views).toEqual([]);
  });

  it('names no run to the hooks when the run is no longer the one of the task', async () => {
    const { hook, state, asked, views } = laterPushes();
    state.isCurrentRun = false;

    await hook.told(PUSH, listed({}));

    expect(asked).toHaveLength(1);
    expect(views).toEqual([null]);
  });

  it('is refused while the pull request is being opened, also before the task of the branch is there', async () => {
    const { hook, openings, state } = laterPushes();
    const push = pushOf('new-branch');
    const opening = PullRequestBeingOpened.begun({
      id: 'opening_1',
      workspaceId: push.workspaceId,
      repository: API,
      branch: Branch.of('new-branch'),
      since: state.now,
    });
    await openings.begin(opening);

    expect(await hook.refusal(push)).toBe(
      'Nothing was pushed. The pull request is being opened. Push again in a minute.',
    );

    state.now = new Date(state.now.getTime() + 5 * 60_000);
    expect(await hook.refusal(push)).toBeNull();

    state.now = opening.since;
    await openings.end(opening);
    expect(await hook.refusal(push)).toBeNull();
  });
  it('stays refused while one of two openings from the branch goes on', async () => {
    const { hook, openings, state } = laterPushes();
    const push = pushOf('new-branch');
    const openingOf = (id: string) =>
      PullRequestBeingOpened.begun({
        id,
        workspaceId: push.workspaceId,
        repository: API,
        branch: Branch.of('new-branch'),
        since: state.now,
      });
    const [first, second] = [openingOf('opening_1'), openingOf('opening_2')];
    await openings.begin(first);
    await openings.begin(second);

    await openings.end(second);
    expect(await hook.refusal(push)).not.toBeNull();

    await openings.end(first);
    expect(await hook.refusal(push)).toBeNull();
  });
});
