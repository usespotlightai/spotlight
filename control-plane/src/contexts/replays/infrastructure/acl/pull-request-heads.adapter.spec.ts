import type { BranchActivityPort } from '@github/application/ports/branch-activity.port';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import { PullRequestHeads } from '@replays/infrastructure/acl/pull-request-heads.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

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

  it('waits a few seconds for GitHub at most', async () => {
    vi.useFakeTimers();
    try {
      const silent = new PullRequestHeads(
        partial<PullRequestPort>({ statusOf: () => new Promise(() => {}) }),
        partial<BranchActivityPort>({ compared: () => new Promise(() => {}) }),
      );
      const waiting = Promise.allSettled([
        silent.headOf(WORKSPACE, { repository: CONFIG, number: 42 }),
        silent.lastSharedBy(WORKSPACE, CONFIG, 'abc', 'def'),
      ]);

      await vi.advanceTimersByTimeAsync(5000);
      for (const each of await waiting) {
        expect(each).toMatchObject({
          status: 'rejected',
          reason: { message: 'GitHub took too long to answer' },
        });
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
