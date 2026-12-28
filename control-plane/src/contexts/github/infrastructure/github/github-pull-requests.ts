import type {
  ChangedPathsDto,
  CommitPullRequestDto,
  OpenedPullRequestDto,
  PullRequestAt,
  PullRequestEditing,
  PullRequestOpening,
  PullRequestMergeabilityDto,
  PullRequestPort,
  PullRequestStatusDto,
} from '@github/application/ports/pull-request.port';
import {
  REPOSITORY_ACCESS,
  type RepositoryAccessPort,
} from '@github/application/ports/repository-access.port';
import type { PullRequestSnapshot } from '@github/domain/aggregates/pull-request.aggregate';
import { repositoryBranchOf } from '@github/domain/services/pull-request-branch';
import { pullRequestStateOf } from '@github/domain/value-objects/pull-request-state.vo';
import {
  answered,
  call,
  callRetrying,
  sending,
} from '@github/infrastructure/github/github.rest';
import {
  type PullRequestPayload,
  pullRequestSnapshotOf,
} from '@github/infrastructure/webhooks/github-webhook.parser';
import { Inject, Injectable } from '@nestjs/common';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { InvalidPullRequestError } from '@shared-kernel/domain/exceptions/invalid-pull-request.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const UNPROCESSABLE = 422;

const FILES_PER_PAGE = 100;

// GitHub lists no more files of a pull request, on all pages together.
const MOST_LISTED = 3_000;

// GitHub names no more files of a comparison. They all come on its first page: the pages after it have only commits.
const MOST_COMPARED = 300;

interface Opened {
  readonly html_url?: string;
  readonly number?: number;
  readonly id?: number;
  readonly state?: string;
  readonly merged?: boolean;
  readonly merged_at?: string | null;
  readonly closed_at?: string | null;
  readonly mergeable?: boolean | null;
  readonly merge_commit_sha?: string | null;
  readonly head?: {
    readonly ref?: string;
    readonly sha?: string;
    readonly repo?: { readonly id?: number } | null;
  };
  readonly base?: {
    readonly ref?: string;
    readonly repo?: { readonly id?: number; readonly full_name?: string };
  };
}

const openedOf = (opened: Opened | undefined): OpenedPullRequestDto | null => {
  const repository = opened?.base?.repo?.full_name;

  return nonEmpty(opened?.html_url) &&
    opened.number !== undefined &&
    opened.number !== 0 &&
    opened.id !== undefined &&
    opened.id !== 0 &&
    nonEmpty(repository)
    ? {
        url: opened.html_url,
        number: opened.number,
        id: opened.id,
        repository,
      }
    : null;
};

const dateOf = (raw: string | null | undefined): Date | null =>
  nonEmpty(raw) ? new Date(raw) : null;

interface Associated {
  readonly number?: number;
  readonly html_url?: string;
  readonly title?: string;
  readonly merged_at?: string | null;
}

const associatedOf = (found: Associated): CommitPullRequestDto[] =>
  found.number !== undefined && found.number !== 0 && nonEmpty(found.html_url)
    ? [
        {
          number: found.number,
          url: found.html_url,
          title: found.title ?? '',
          merged: Boolean(found.merged_at),
        },
      ]
    : [];

interface ChangedFile {
  readonly filename?: string;
  readonly previous_filename?: string;
}

// As many files as GitHub names at most may be all of them or not, and it does not say which.
const changedPathsOf = (
  files: readonly ChangedFile[],
  most: number,
): ChangedPathsDto => ({
  paths: [
    ...new Set(
      files.flatMap((each) =>
        [each.filename, each.previous_filename].filter(nonEmpty),
      ),
    ),
  ],
  complete: files.length < most,
});

interface Compared {
  readonly files?: ChangedFile[];
}

@Injectable()
export class GitHubPullRequests implements PullRequestPort {
  constructor(
    @Inject(REPOSITORY_ACCESS)
    private readonly access: RepositoryAccessPort,
  ) {}

  async open(opening: PullRequestOpening): Promise<OpenedPullRequestDto> {
    const token = await this.tokenFor(opening.workspaceId);

    return this.pullRequest(
      opening,
      token,
      opening.base ?? (await this.defaultBranch(opening.repository, token)),
    );
  }

  async edit(editing: PullRequestEditing): Promise<void> {
    const repository = editing.pullRequest.repository;
    const number = editing.pullRequest.number;

    if (repository === null || number === null) {
      throw new InvalidPullRequestError(
        `at ${editing.pullRequest.value} is not a GitHub pull request`,
      );
    }

    await answered(
      await callRetrying(
        `${this.at(repository)}/pulls/${number}`,
        await this.tokenFor(editing.workspaceId),
        {
          ...sending({
            title: editing.title,
            ...(editing.body === null ? {} : { body: editing.body }),
          }),
          method: 'PATCH',
        },
      ),
      `GitHub would not edit ${editing.pullRequest.value}`,
    );
  }

  async statusOf(at: PullRequestAt): Promise<PullRequestStatusDto> {
    const found = await this.found(at);
    const state = pullRequestStateOf({
      state: found.state ?? null,
      merged: found.merged === true,
      mergedAt: found.merged_at ?? null,
    });
    const known = {
      gitHubId: found.id ?? null,
      mergeCommit: found.merge_commit_sha ?? null,
      head: found.head?.sha ?? null,
    };

    if (state === 'merged') {
      return { state, closedAt: dateOf(found.merged_at), ...known };
    }

    return state === 'closed'
      ? { state, closedAt: dateOf(found.closed_at), ...known }
      : { state, closedAt: null, ...known };
  }

  async snapshotOf(at: PullRequestAt): Promise<PullRequestSnapshot | null> {
    return pullRequestSnapshotOf(
      await answered<PullRequestPayload>(
        await callRetrying(
          `${this.at(at.repository)}/pulls/${at.number}`,
          await this.tokenFor(at.workspaceId),
        ),
        `GitHub would not return ${at.repository.value}#${at.number}`,
      ),
    );
  }

  async newestFromBranch(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
  ): Promise<PullRequestSnapshot | null> {
    const found = await answered<PullRequestPayload[]>(
      await callRetrying(
        `${this.at(repository)}/pulls?state=all&sort=created&direction=desc&per_page=1&head=${encodeURIComponent(`${repository.owner}:${branch}`)}`,
        await this.tokenFor(workspaceId),
      ),
      `GitHub would not list the pull requests from ${branch}`,
    );

    const newest = firstOf(found);

    return newest === undefined ? null : pullRequestSnapshotOf(newest);
  }

  async mergeabilityOf(at: PullRequestAt): Promise<PullRequestMergeabilityDto> {
    const found = await this.found(at);

    return {
      state: pullRequestStateOf({
        state: found.state ?? null,
        merged: found.merged === true,
        mergedAt: found.merged_at ?? null,
      }),
      mergeable: typeof found.mergeable === 'boolean' ? found.mergeable : null,
      branch: repositoryBranchOf(
        {
          ref: found.head?.ref ?? null,
          repository: found.head?.repo && (found.head.repo.id ?? null),
        },
        found.base?.repo?.id ?? null,
      ),
      base: found.base?.ref ?? null,
      head: found.head?.sha ?? null,
    };
  }

  async close(at: PullRequestAt): Promise<Date | null> {
    const closed = await answered<Opened>(
      await callRetrying(
        `${this.at(at.repository)}/pulls/${at.number}`,
        await this.tokenFor(at.workspaceId),
        { ...sending({ state: 'closed' }), method: 'PATCH' },
      ),
      `GitHub would not close ${at.repository.value}#${at.number}`,
    );

    return dateOf(closed.closed_at);
  }

  async merge(at: PullRequestAt, head: string): Promise<void> {
    await answered(
      await callRetrying(
        `${this.at(at.repository)}/pulls/${at.number}/merge`,
        await this.tokenFor(at.workspaceId),
        { ...sending({ merge_method: 'squash', sha: head }), method: 'PUT' },
      ),
      `GitHub would not merge ${at.repository.value}#${at.number}`,
    );
  }

  async retarget(at: PullRequestAt, base: string | null): Promise<void> {
    const token = await this.tokenFor(at.workspaceId);
    const into = base ?? (await this.defaultBranch(at.repository, token));

    await answered(
      await callRetrying(
        `${this.at(at.repository)}/pulls/${at.number}`,
        token,
        {
          ...sending({ base: into }),
          method: 'PATCH',
        },
      ),
      `GitHub would not move ${at.repository.value}#${at.number} into ${into}`,
    );
  }

  async comment(at: PullRequestAt, body: string): Promise<void> {
    await answered(
      await call(
        `${this.at(at.repository)}/issues/${at.number}/comments`,
        await this.tokenFor(at.workspaceId),
        sending({ body }),
      ),
      `GitHub would not comment on ${at.repository.value}#${at.number}`,
    );
  }

  async changedOn(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
    base: string | null,
  ): Promise<ChangedPathsDto> {
    const token = await this.tokenFor(workspaceId);
    const into = base ?? (await this.defaultBranch(repository, token));

    const compared = await answered<Compared>(
      await callRetrying(
        `${this.at(repository)}/compare/${encodeURI(into)}...${encodeURI(branch)}?per_page=1`,
        token,
      ),
      `GitHub would not compare ${branch} with ${into}`,
    );

    // An answer that names no list at all says nothing of what changed.
    return compared.files === undefined
      ? { paths: [], complete: false }
      : changedPathsOf(compared.files, MOST_COMPARED);
  }

  async changedIn(
    workspaceId: WorkspaceId,
    repository: Repository,
    pullRequest: PullRequestUrl,
  ): Promise<ChangedPathsDto> {
    const number = pullRequest.number;

    if (number === null) {
      throw new InvalidPullRequestError(
        `at ${pullRequest.value} is not a GitHub pull request`,
      );
    }

    const token = await this.tokenFor(workspaceId);

    const files: ChangedFile[] = [];

    for (let page = 1; files.length < MOST_LISTED; page += 1) {
      const listed = await answered<ChangedFile[]>(
        await callRetrying(
          `${this.at(repository)}/pulls/${number}/files?per_page=${FILES_PER_PAGE}&page=${page}`,
          token,
        ),
        `GitHub would not list the files that ${pullRequest.value} changes`,
      );

      files.push(...listed);

      if (listed.length < FILES_PER_PAGE) {
        break;
      }
    }

    return changedPathsOf(files, MOST_LISTED);
  }

  async ofCommit(
    workspaceId: WorkspaceId,
    repository: Repository,
    sha: string,
  ): Promise<readonly CommitPullRequestDto[]> {
    const found = await answered<Associated[]>(
      await callRetrying(
        `${this.at(repository)}/commits/${encodeURIComponent(sha)}/pulls?per_page=${FILES_PER_PAGE}`,
        await this.tokenFor(workspaceId),
      ),
      `GitHub would not list the pull requests of ${repository.value}@${sha}`,
    );

    return found.flatMap(associatedOf);
  }

  private async found(at: PullRequestAt): Promise<Opened> {
    return answered<Opened>(
      await callRetrying(
        `${this.at(at.repository)}/pulls/${at.number}`,
        await this.tokenFor(at.workspaceId),
      ),
      `GitHub would not return ${at.repository.value}#${at.number}`,
    );
  }

  private async pullRequestFor(
    opening: Pick<PullRequestOpening, 'repository' | 'branch'>,
    token: string,
    into: string,
  ): Promise<OpenedPullRequestDto | null> {
    const open = await answered<Opened[]>(
      await callRetrying(
        `${this.at(opening.repository)}/pulls?state=open&base=${encodeURIComponent(into)}&head=${encodeURIComponent(`${opening.repository.owner}:${opening.branch}`)}`,
        token,
      ),
      `GitHub would not list the open pull requests for ${opening.branch}`,
    );

    return openedOf(open[0]);
  }

  private async pullRequest(
    opening: PullRequestOpening,
    token: string,
    into: string,
  ): Promise<OpenedPullRequestDto> {
    const response = await callRetrying(
      `${this.at(opening.repository)}/pulls`,
      token,
      sending({
        title: opening.title,
        body: opening.body,
        head: opening.branch,
        base: into,
      }),
    );

    const already =
      response.status === UNPROCESSABLE
        ? await this.pullRequestFor(opening, token, into)
        : null;

    if (already) {
      return already;
    }

    const opened = openedOf(
      await answered<Opened>(
        response,
        'GitHub would not open the pull request',
      ),
    );

    if (!opened) {
      throw new UpstreamError(
        'GitHub would not open the pull request',
        'The answer had no pull request URL, number, id or repository',
      );
    }

    return opened;
  }

  private async defaultBranch(
    repository: Repository,
    token: string,
  ): Promise<string> {
    const found = await answered<{ default_branch: string }>(
      await callRetrying(this.at(repository), token),
      `GitHub would not return the default branch of ${repository.value}`,
    );

    return found.default_branch;
  }

  private at(repository: Repository): string {
    return `/repos/${repository.owner}/${repository.name}`;
  }

  private async tokenFor(workspaceId: WorkspaceId): Promise<string> {
    const { password } = await this.access.credential(workspaceId);

    return password;
  }
}
