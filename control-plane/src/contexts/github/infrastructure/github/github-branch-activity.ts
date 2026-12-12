import { NoGitHubInstallationError } from '@github/application/errors/no-github-installation.error';
import type {
  BranchActivityPort,
  ComparedCommitsDto,
} from '@github/application/ports/branch-activity.port';
import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import type { BranchPush } from '@github/domain/services/pushes-on-base';
import {
  answered,
  callRetrying,
} from '@github/infrastructure/github/github.rest';
import { RecentReads } from '@github/infrastructure/github/recent-reads';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const API = 'https://api.github.com';

const PER_PAGE = 100;

const MOST_PAGES = 30;

const NO_COMMIT = /^0+$/;

const MOST_FILES = 300;

// What GitHub said of two commits never changes, so a comparison is kept in memory up to this many characters of paths.
const KEPT_PATHS = 4 * 1024 * 1024;

const COMMIT = /^[0-9a-f]{40}$/i;

const UNAUTHORIZED = 401;

const REFUSED_TOKEN: ReadonlySet<number> = new Set([401, 403, 404]);

interface Activity {
  readonly id?: number;
  readonly after?: string;
  readonly timestamp?: string;
}

interface Comparison {
  readonly merge_base_commit?: { readonly sha?: string };
  readonly files?: readonly {
    readonly filename?: string;
    readonly previous_filename?: string;
  }[];
}

const pushesOf = (activities: readonly Activity[]): BranchPush[] =>
  activities.flatMap((each) =>
    each.id !== undefined &&
    nonEmpty(each.after) &&
    !NO_COMMIT.test(each.after) &&
    nonEmpty(each.timestamp)
      ? [{ id: each.id, after: each.after, at: new Date(each.timestamp) }]
      : [],
  );

const nextOf = (response: Response): string | null => {
  const next = /<([^>]+)>;\s*rel="next"/.exec(
    response.headers.get('link') ?? '',
  )?.[1];

  if (next === undefined || !URL.canParse(next)) {
    return null;
  }

  const url = new URL(next);

  return url.origin === API ? `${url.pathname}${url.search}` : null;
};

export class GitHubBranchActivity implements BranchActivityPort {
  // Keyed by workspace as well, so a comparison one installation could read never answers another.
  readonly #comparisons = new RecentReads<ComparedCommitsDto>(
    KEPT_PATHS,
    (compared) =>
      compared.changed.reduce((size, each) => size + each.length, 0),
  );

  constructor(private readonly access: RepositoryAccessPort) {}

  async pushesTo(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
    before: number | null,
  ): Promise<readonly BranchPush[] | null> {
    const token = await this.tokenFor(workspaceId);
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

      if (before !== null && pushes.some((each) => each.id < before)) {
        return found;
      }

      path = nextOf(response);
    }

    // Activity that ends before the push asked about, or pages left unread, says nothing of what came before.
    return before === null && path === null ? found : null;
  }

  async compared(
    workspaceId: WorkspaceId,
    repository: Repository,
    base: string,
    head: string,
  ): Promise<ComparedCommitsDto> {
    // Only two commits named by their full ids compare the same for good: a branch or short id may name another commit later.
    const key =
      COMMIT.test(base) && COMMIT.test(head)
        ? `${workspaceId.value}:${repository.value}#${base}...${head}`
        : null;
    const kept = key === null ? undefined : this.#comparisons.get(key);

    if (kept !== undefined) {
      return kept;
    }

    const comparison = await answered<Comparison>(
      await callRetrying(
        `/repos/${repository.owner}/${repository.name}/compare/${base}...${head}?per_page=1`,
        await this.tokenFor(workspaceId),
      ),
      `GitHub would not compare ${head} with ${base} in ${repository.value}`,
    );

    const files = comparison.files ?? [];
    const mergeBase = comparison.merge_base_commit?.sha;

    const compared: ComparedCommitsDto = {
      mergeBase: nonEmpty(mergeBase) ? mergeBase : null,
      changed:
        files.length >= MOST_FILES
          ? []
          : files.flatMap((each) =>
              [each.filename, each.previous_filename].filter(nonEmpty),
            ),
    };

    if (key !== null) {
      this.#comparisons.set(key, compared);
    }

    return compared;
  }

  // A workspace GitHub will not give a token for cannot be read until a person reconnects it: that is no failure to retry.
  private async tokenFor(workspaceId: WorkspaceId): Promise<string> {
    try {
      return (await this.access.credential(workspaceId)).password;
    } catch (error) {
      if (
        error instanceof NoGitHubInstallationError ||
        (error instanceof UpstreamError &&
          error.status !== null &&
          REFUSED_TOKEN.has(error.status))
      ) {
        throw new UpstreamError(
          'GitHub would not give Spotlight a token for the workspace',
          error.message,
          UNAUTHORIZED,
          false,
        );
      }
      throw error;
    }
  }
}
