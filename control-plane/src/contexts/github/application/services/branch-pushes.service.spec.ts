import type { BranchActivityPort } from '@github/application/ports/branch-activity.port';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import { BranchPushes } from '@github/application/services/branch-pushes.service';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');

const PULL_REQUEST = PullRequestUrl.of('https://github.com/acme/api/pull/7');

const at = (minute: number) => new Date(Date.UTC(2026, 11, 10, 10, minute));

const mergeability = {
  mergeabilityOf: async () => ({
    state: 'open' as const,
    mergeable: false,
    branch: 'feat/team-filter',
    base: 'main',
    head: 'h1',
  }),
};

const FILES: Readonly<Record<string, readonly string[]>> = {
  'm1...h1': ['CHANGELOG.md', 'api/src/a.ts'],
  'm1...m2': ['CHANGELOG.md'],
  'm1...m3': ['CHANGELOG.md', 'api/src/b.ts'],
  'm2...h0': ['CHANGELOG.md', 'api/src/a.ts'],
  'm2...m3': ['api/src/b.ts'],
};

// The branch took h1 after main's m1; main took m2 at minute 3 and m3 at minute 9.
const activity = (asked: string[]): BranchActivityPort => ({
  pushesTo: async (_workspace, _repository, branch) =>
    branch === 'main'
      ? [
          { id: 50, after: 'm3', at: at(9) },
          { id: 30, after: 'm2', at: at(3) },
          { id: 10, after: 'm1', at: at(1) },
        ]
      : [{ id: 20, after: 'h1', at: at(2) }],
  compared: async (_workspace, _repository, base, head) => {
    asked.push(`${base}...${head}`);

    return {
      mergeBase: null,
      changed: FILES[`${base}...${head}`] ?? [],
    };
  },
});

const defaults: string[] = [];

const pushesOf = (
  pullRequests: Pick<PullRequestPort, 'mergeabilityOf'>,
  branches: BranchActivityPort,
) =>
  new BranchPushes(pullRequests, branches, {
    defaultBranchNameOf: async (_workspace, repository) => {
      defaults.push(repository.value);
      return 'main';
    },
  });

describe('BranchPushes', () => {
  it('reads what the base changed after a head held it, up to the send-back', async () => {
    const asked: string[] = [];

    expect(
      await pushesOf(mergeability, activity(asked)).onBase(
        WORKSPACE,
        PULL_REQUEST,
        ['h1'],
        { onGitHub: at(5) },
      ),
    ).toEqual([{ head: 'h1', baseMoved: true }]);
    expect(asked).toEqual(['m1...h1', 'm1...m2']);
  });

  it('says it does not know when GitHub’s activity of the base does not reach the branch’s pushes (R11-P3-13)', async () => {
    const asked: string[] = [];
    const known = activity(asked);

    expect(
      await pushesOf(mergeability, {
        ...known,
        pushesTo: async (workspace, repository, branch, before) =>
          branch === 'main'
            ? null
            : known.pushesTo(workspace, repository, branch, before),
      }).onBase(WORKSPACE, PULL_REQUEST, ['h1'], { onGitHub: at(5) }),
    ).toBeNull();
    expect(asked).toEqual([]);
  });

  it('compares nothing more when the base took nothing before the send-back', async () => {
    const asked: string[] = [];

    expect(
      await pushesOf(mergeability, activity(asked)).onBase(
        WORKSPACE,
        PULL_REQUEST,
        ['h1'],
        { onGitHub: at(2) },
      ),
    ).toEqual([{ head: 'h1', baseMoved: false }]);
    expect(asked).toEqual([]);
  });

  it('leaves out the base’s work before a head was pushed, which its run could have taken however long it ran (R11-P3-30)', async () => {
    const asked: string[] = [];
    const known = activity(asked);

    expect(
      await pushesOf(mergeability, {
        ...known,
        pushesTo: async (workspace, repository, branch, before) =>
          branch === 'main'
            ? known.pushesTo(workspace, repository, branch, before)
            : [{ id: 40, after: 'h0', at: at(4) }],
      }).onBase(WORKSPACE, PULL_REQUEST, ['h0'], { onGitHub: at(10) }),
    ).toEqual([{ head: 'h0', baseMoved: false }]);
    expect(asked).toEqual(['m2...h0', 'm2...m3']);
  });

  it('reads the send-back the same after a later force-push and merge, by how long after its run started it came (R11-P3-30)', async () => {
    const asked: string[] = [];
    const known = activity(asked);

    expect(
      await pushesOf(mergeability, {
        ...known,
        pushesTo: async (workspace, repository, branch, before) =>
          branch === 'main'
            ? known.pushesTo(workspace, repository, branch, before)
            : [
                { id: 60, after: 'forced', at: at(10) },
                { id: 20, after: 'h1', at: at(2) },
              ],
      }).onBase(WORKSPACE, PULL_REQUEST, ['h1'], {
        afterRunStartMs: 3 * 60_000,
      }),
    ).toEqual([{ head: 'h1', baseMoved: true }]);
  });

  it('says it does not know when GitHub names no branch or base for the pull request (R11-P3-30)', async () => {
    expect(
      await pushesOf(
        {
          mergeabilityOf: async () => ({
            state: 'merged' as const,
            mergeable: null,
            branch: null,
            base: 'main',
            head: null,
          }),
        },
        activity([]),
      ).onBase(WORKSPACE, PULL_REQUEST, ['h1'], { onGitHub: at(5) }),
    ).toBeNull();
  });

  describe('movedUnder', () => {
    const on = {
      workspaceId: WORKSPACE,
      repository: Repository.of('acme/api'),
      branch: 'feat/team-filter',
      base: 'main',
    };

    it('reads the base’s work since the head was pushed, up to now, by commit order', async () => {
      expect(
        await pushesOf(mergeability, activity([])).movedUnder(on, 'h1'),
      ).toBe(true);
    });

    it('is false when the base took no work under the head, and null when GitHub’s activity does not reach its push', async () => {
      const known = activity([]);

      expect(
        await pushesOf(mergeability, {
          ...known,
          compared: async () => ({ mergeBase: null, changed: [] }),
        }).movedUnder(on, 'h1'),
      ).toBe(false);
      expect(
        await pushesOf(mergeability, {
          ...known,
          pushesTo: async () => null,
        }).movedUnder(on, 'h1'),
      ).toBeNull();
    });

    it('is null, not false, while GitHub’s activity lags the head’s push', async () => {
      expect(
        await pushesOf(mergeability, activity([])).movedUnder(on, 'h2'),
      ).toBeNull();
    });
  });

  describe('onBranch', () => {
    const repository = Repository.of('acme/api');

    it('reads a branch with no pull request against the base it names (R11-P3-58)', async () => {
      const asked: string[] = [];

      expect(
        await pushesOf(mergeability, activity(asked)).onBranch(
          WORKSPACE,
          { repository, branch: 'feat/team-filter', base: 'main' },
          ['h1'],
          { onGitHub: at(5) },
        ),
      ).toEqual([{ head: 'h1', baseMoved: true }]);
      expect(asked).toEqual(['m1...h1', 'm1...m2']);
    });

    it('reads it against the repository’s default branch when the task names no base', async () => {
      defaults.length = 0;

      expect(
        await pushesOf(mergeability, activity([])).onBranch(
          WORKSPACE,
          { repository, branch: 'feat/team-filter', base: null },
          ['h1'],
          { onGitHub: at(2) },
        ),
      ).toEqual([{ head: 'h1', baseMoved: false }]);
      expect(defaults).toEqual(['acme/api']);
    });

    it('asks GitHub nothing for no heads', async () => {
      const asked: string[] = [];

      expect(
        await pushesOf(mergeability, activity(asked)).onBranch(
          WORKSPACE,
          { repository, branch: 'feat/team-filter', base: null },
          [],
          { onGitHub: at(5) },
        ),
      ).toEqual([]);
      expect(asked).toEqual([]);
    });
  });
});
