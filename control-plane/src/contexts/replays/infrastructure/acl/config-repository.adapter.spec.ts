import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type {
  BranchHead,
  CommitMark,
  RepositoryContentsPort,
} from '@github/application/ports/repository-contents.port';
import { ConfigRepository } from '@replays/infrastructure/acl/config-repository.adapter';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

type PullRequestSnapshot = NonNullable<
  Awaited<ReturnType<PullRequestPort['newestFromBranch']>>
>;

const WORKSPACE = WorkspaceId.of('ws_1');

const PLATFORM = Repository.of('acme/platform');

const BRANCH = 'spotlight/search-1-terse';

const MARK = 'Spotlight-Config-Change: pr_1';

const CLOSED_AT = new Date('2026-10-01T09:00:00.000Z');

const newest = (gitHubId: number | null) =>
  new ConfigRepository(
    partial<RepositoryContentsPort>({}),
    partial<PullRequestPort>({
      newestFromBranch: async () =>
        partial<PullRequestSnapshot>({
          url: PullRequestUrl.of('https://github.com/acme/platform/pull/7'),
          repository: PLATFORM,
          number: 7,
          gitHubId,
          state: 'closed',
          closedAt: CLOSED_AT,
        }),
    }),
  ).newestFrom(WORKSPACE, PLATFORM, BRANCH);

const ownHeadOf = async (
  head: BranchHead | null,
  kept: string | null = null,
) => {
  const asked: CommitMark[] = [];
  const own = await new ConfigRepository(
    partial<RepositoryContentsPort>({
      headOfBranch: async (_workspace, _repository, _branch, mark) => {
        asked.push(mark);

        return head;
      },
    }),
    partial<PullRequestPort>({}),
  ).ownHead(WORKSPACE, PLATFORM, BRANCH, { mark: MARK, kept });

  return { asked, own };
};

describe('ConfigRepository', () => {
  it('hands out the newest pull request from a branch as GitHub has it', async () => {
    expect(await newest(707)).toEqual({
      url: 'https://github.com/acme/platform/pull/7',
      number: 7,
      hostId: 707,
      repository: 'acme/platform',
      state: 'closed',
      closedAt: CLOSED_AT,
    });
  });

  it('tries again later rather than take a pull request without its id for none', async () => {
    const failed: unknown = await newest(null).catch((error: unknown) => error);

    expect(failed).toBeInstanceOf(UpstreamError);
    expect(failed).toMatchObject({ retryable: true });
  });

  it('knows its own commit by the mark that names its parent and files, and no other', async () => {
    expect(await ownHeadOf({ commit: 'c1', isMarked: true })).toEqual({
      asked: [{ line: MARK, sealed: true }],
      own: 'c1',
    });
    expect((await ownHeadOf({ commit: 'c1', isMarked: false })).own).toBeNull();
    expect((await ownHeadOf(null, 'c1')).own).toBeNull();
  });

  it('knows a commit without a mark as its own only when it is the one it kept', async () => {
    const head = { commit: 'c1', isMarked: false };

    expect((await ownHeadOf(head, 'c1')).own).toBe('c1');
    expect((await ownHeadOf(head, 'c0')).own).toBeNull();
  });
});
