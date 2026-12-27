import type { BranchActivityPort } from '@github/application/ports/branch-activity.port';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { RepositorySettingsPort } from '@github/application/ports/repository-settings.port';
import { PullRequestHeads } from '@replays/infrastructure/acl/pull-request-heads.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const CONFIG = Repository.of('acme/config');

const reading = (head: string | null) =>
  new PullRequestHeads(
    partial<PullRequestPort>({
      statusOf: async ({ workspaceId, repository, number }) => ({
        state: 'open',
        closedAt: null,
        gitHubId: null,
        head: head === null ? null : `${head} of ${repository.value}#${number}`,
        mergeCommit: `merge in ${workspaceId.value}`,
      }),
    }),
    partial<BranchActivityPort>({
      compared: async (workspaceId, repository, base, commit) => ({
        mergeBase: `${workspaceId.value} ${repository.value} ${base} ${commit}`,
        changed: [],
      }),
    }),
    partial<RepositorySettingsPort>({}),
  );

const AT = { repository: CONFIG, number: 42 };

// Pull request 42 goes into `release`; what each branch shares with commit abc.
const branching = (
  shared: Record<string, string | null>,
  base: string | null = 'release',
  branch: string | null = null,
) =>
  new PullRequestHeads(
    partial<PullRequestPort>({
      mergeabilityOf: async ({ repository, number }) => {
        expect(`${repository.value}#${number}`).toBe('acme/config#42');

        return {
          state: 'open',
          mergeable: null,
          branch,
          head: null,
          base,
        };
      },
    }),
    partial<BranchActivityPort>({
      compared: async (_workspace, repository, branch, commit) => {
        expect(`${repository.value} ${commit}`).toBe('acme/config abc');

        return { mergeBase: shared[branch] ?? null, changed: [] };
      },
    }),
    partial<RepositorySettingsPort>({
      defaultBranchNameOf: async (_workspace, repository) =>
        repository.value === 'acme/config' ? 'main' : 'elsewhere',
    }),
  );

describe('PullRequestHeads', () => {
  it('reads the head of the pull request and the commit that merges it for a try', async () => {
    const at = { repository: CONFIG, number: 42 };

    expect(await reading('abc').headOf(WORKSPACE, at)).toEqual({
      commit: 'abc of acme/config#42',
      merged: 'merge in ws_1',
    });
    expect(await reading(null).headOf(WORKSPACE, at)).toBeNull();
  });

  it('reads the newest commit that the head and another commit both hold', async () => {
    expect(
      await reading('abc').lastSharedBy(WORKSPACE, CONFIG, 'abc', 'def'),
    ).toBe('ws_1 acme/config abc def');
  });

  it.each([
    ['the base holds it', { release: 'abc1234', main: 'other' }, true],
    [
      'the default branch holds it',
      { release: 'other', main: 'abc1234' },
      true,
    ],
    ['neither holds it', { release: 'other', main: 'older' }, false],
  ])('asks if %s', async (_, shared: Record<string, string>, held) => {
    expect(
      await branching(shared).isOnBaseOrDefault(WORKSPACE, AT, 'abc'),
    ).toBe(held);
  });

  it('does not ask the default branch when that is what the pull request merges', async () => {
    const shared = { release: 'other', main: 'abc1234' };

    expect(
      await branching(shared, 'release', 'main').isOnBaseOrDefault(
        WORKSPACE,
        AT,
        'abc',
      ),
    ).toBe(false);
    expect(
      await branching(shared, 'release', 'topic').isOnBaseOrDefault(
        WORKSPACE,
        AT,
        'abc',
      ),
    ).toBe(true);
  });

  it('still asks the base when the pull request merges the default branch', async () => {
    expect(
      await branching(
        { release: 'abc1234', main: 'other' },
        'release',
        'main',
      ).isOnBaseOrDefault(WORKSPACE, AT, 'abc'),
    ).toBe(true);
  });

  it('fails when GitHub does not name the base, or not the commit that a branch shares', async () => {
    await expect(
      branching({ release: null, main: 'other' }).isOnBaseOrDefault(
        WORKSPACE,
        AT,
        'abc',
      ),
    ).rejects.toThrow('did not say');
    await expect(
      branching({}, null).isOnBaseOrDefault(WORKSPACE, AT, 'abc'),
    ).rejects.toThrow('did not name');
  });
});
