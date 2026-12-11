import type {
  BranchPushesPort,
  PushOnBaseDto,
} from '@github/application/ports/branch-pushes.port';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import {
  type BranchPush,
  headsAgainstBase,
} from '@github/domain/services/pushes-on-base';
import {
  answered,
  callRetrying,
} from '@github/infrastructure/github/github.rest';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const API = 'https://api.github.com';

const PER_PAGE = 100;

// GitHub keeps a repository's activity for 90 days; a busy base branch still fits in these.
const MOST_PAGES = 30;

const NO_COMMIT = /^0+$/;

const HOLDS_BASE: ReadonlySet<string> = new Set(['ahead', 'identical']);

interface Activity {
  readonly id?: number;
  readonly after?: string;
}

const pushesOf = (activities: readonly Activity[]): BranchPush[] =>
  activities.flatMap((each) =>
    each.id !== undefined && nonEmpty(each.after) && !NO_COMMIT.test(each.after)
      ? [{ id: each.id, after: each.after }]
      : [],
  );

const nextOf = (response: Response): string | null => {
  const link = response.headers.get('link') ?? '';
  const next = /<([^>]+)>;\s*rel="next"/.exec(link)?.[1];

  return next?.startsWith(API) === true ? next.slice(API.length) : null;
};

export class GitHubBranchPushes implements BranchPushesPort {
  constructor(
    private readonly access: RepositoryAccessPort,
    private readonly pullRequests: Pick<PullRequestPort, 'mergeabilityOf'>,
  ) {}

  async onBase(
    workspaceId: WorkspaceId,
    pullRequest: PullRequestUrl,
    heads: readonly string[],
  ): Promise<readonly PushOnBaseDto[]> {
    const repository = pullRequest.repository;
    const number = pullRequest.number;

    if (heads.length === 0 || !repository || number === null) {
      return [];
    }

    const { branch, base } = await this.pullRequests.mergeabilityOf({
      workspaceId,
      repository,
      number,
    });

    if (!nonEmpty(branch) || !nonEmpty(base)) {
      return [];
    }

    const { password: token } = await this.access.credential(workspaceId);
    const pushed = await this.pushes(repository, branch, token, null);

    if (pushed.length === 0) {
      return [];
    }

    const first = Math.min(...pushed.map((each) => each.id));
    const against = headsAgainstBase(
      heads,
      pushed,
      await this.pushes(repository, base, token, first),
    );

    return Promise.all(
      against.map(async (each) => ({
        head: each.head,
        heldBase: await this.holds(repository, each.head, each.baseTip, token),
        baseMovedSince: each.baseMovedSince,
      })),
    );
  }

  // The branch's pushes, newest first, back to the first one before `until` when given.
  private async pushes(
    repository: Repository,
    branch: string,
    token: string,
    until: number | null,
  ): Promise<BranchPush[]> {
    const found: BranchPush[] = [];
    let path: string | null =
      `/repos/${repository.owner}/${repository.name}/activity?ref=${encodeURIComponent(`refs/heads/${branch}`)}&per_page=${PER_PAGE}`;

    for (let page = 0; path !== null && page < MOST_PAGES; page += 1) {
      const response = await callRetrying(path, token);
      const pushes = pushesOf(
        await answered<Activity[]>(
          response,
          `GitHub would not list the pushes to ${branch} in ${repository.value}`,
        ),
      );

      found.push(...pushes);

      if (until !== null && pushes.some((each) => each.id < until)) {
        break;
      }

      path = nextOf(response);
    }

    return found;
  }

  private async holds(
    repository: Repository,
    head: string,
    baseTip: string,
    token: string,
  ): Promise<boolean> {
    const compared = await answered<{ status?: string }>(
      await callRetrying(
        `/repos/${repository.owner}/${repository.name}/compare/${baseTip}...${head}?per_page=1`,
        token,
      ),
      `GitHub would not compare ${head} with ${baseTip} in ${repository.value}`,
    );

    return HOLDS_BASE.has(compared.status ?? '');
  }
}
