// The code host for the oracles of config pull requests: one repository with the file of a line, behind Spotlight's own adapter.
import { BranchTakenError } from '@github/application/errors/branch-taken.error';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { RepositoryContentsPort } from '@github/application/ports/repository-contents.port';
import { STATION_VIEW } from '@replays/application/services/replays.fake-spec';
import { ConfigRepository } from '@replays/infrastructure/acl/config-repository.adapter';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const REPOSITORY = 'acme/platform';

const FILE = 'teams/core/delivery.tf';

export interface ConfigPull {
  readonly number: number;
  readonly hostId: number;
  readonly branch: string;
  state: 'open' | 'closed' | 'merged';
  readonly comments: string[];
}

interface Commit {
  readonly message: string;
  readonly text: string;
}

export type HostPoint =
  | 'before the file is read'
  | 'before the commit'
  | 'once the commit is on the host'
  | 'before it is opened'
  | 'once it is opened'
  | 'before its state is read'
  | 'before it is merged'
  | 'once it is merged';

export class ConfigHost {
  readonly pulls: ConfigPull[] = [];
  // The commit each merge was asked for.
  readonly merges: string[] = [];
  private readonly commits = new Map<string, Commit>([
    ['main_1', { message: 'Initial', text: 'the line\n' }],
  ]);
  private readonly heads = new Map<string, string>([['main', 'main_1']]);

  constructor(private readonly reached: (point: HostPoint) => Promise<void>) {}

  // The branches beside the main one.
  get branches(): readonly string[] {
    return [...this.heads.keys()].filter((each) => each !== 'main');
  }

  get main(): string {
    return this.textOf(this.headOf('main') ?? '');
  }

  headOf(branch: string): string | null {
    return this.heads.get(branch) ?? null;
  }

  textOf(commit: string): string {
    const found = this.commits.get(commit);

    if (!found) {
      throw new Error(`no commit ${commit}`);
    }

    return found.text;
  }

  // Somebody commits to the branch.
  pushed(branch: string, message: string): void {
    const head = this.headOf(branch);

    if (head !== null) {
      this.put(branch, {
        message,
        text: `${this.textOf(head)}${message}\n`,
      });
    }
  }

  // A pull request that is there already.
  opens(branch: string, text: string): ConfigPull {
    this.put(branch, { message: 'As it was opened', text });

    return this.added(branch);
  }

  readonly port = new ConfigRepository(
    partial<RepositoryContentsPort>({
      fileAt: async (workspace, repository, path, ref) => {
        this.here(workspace, repository);
        await this.reached('before the file is read');

        const commit = ref ?? this.headOf('main') ?? '';

        return path === FILE
          ? {
              content: this.textOf(commit),
              blobSha: `blob of ${commit}`,
              commit,
              defaultBranch: 'main',
            }
          : null;
      },
      filesUnder: async (workspace, repository, directory, commit) => {
        this.here(workspace, repository);

        return directory === 'teams/core'
          ? [{ path: FILE, content: this.textOf(commit) }]
          : [];
      },
      pathsAt: async (workspace, repository) => {
        this.here(workspace, repository);

        return [{ path: FILE, isLink: false }];
      },
      committed: async (workspace, repository, commit) => {
        this.here(workspace, repository);
        await this.reached('before the commit');
        this.textOf(commit.base);

        const head = this.headOf(commit.branch);

        // As GitHub's adapter moves a branch: only from a commit it knows as its own.
        if (
          head !== null &&
          head !== commit.base &&
          head !== commit.replacing &&
          !(
            nonEmpty(commit.mark) &&
            this.messageOf(head).endsWith(`\n${commit.mark}`)
          )
        ) {
          throw new BranchTakenError(commit.branch);
        }

        const written = this.put(commit.branch, {
          message: `${commit.message}\n\n${commit.mark ?? ''}`,
          text: commit.files
            .filter((each) => each.path === FILE)
            .map((each) => each.content)
            .join(''),
        });

        await this.reached('once the commit is on the host');

        return written;
      },
    }),
    partial<PullRequestPort>({
      open: async ({ workspaceId, repository, branch }) => {
        this.here(workspaceId, repository);
        await this.reached('before it is opened');
        if (this.headOf(branch) === null) {
          throw new UpstreamError('GitHub', `no branch ${branch}`, 422, false);
        }

        // GitHub's adapter answers with the one already open from the branch.
        const pull =
          this.pulls.find(
            (each) => each.branch === branch && each.state === 'open',
          ) ?? this.added(branch);

        await this.reached('once it is opened');

        return {
          url: `https://github.com/${REPOSITORY}/pull/${pull.number}`,
          number: pull.number,
          id: pull.hostId,
          repository: REPOSITORY,
        };
      },
      statusOf: async ({ workspaceId, repository, number }) => {
        const pull = this.at(workspaceId, repository, number);

        await this.reached('before its state is read');

        return {
          state: pull.state,
          closedAt: null,
          gitHubId: pull.hostId,
          mergeCommit: null,
          head: this.headOf(pull.branch),
        };
      },
      merge: async ({ workspaceId, repository, number }, head) => {
        const pull = this.at(workspaceId, repository, number);

        await this.reached('before it is merged');
        // GitHub merges it only as it is at that commit, and once.
        if (pull.state !== 'open' || this.headOf(pull.branch) !== head) {
          throw new UpstreamError('GitHub', 'would not merge', 409, false);
        }

        this.merges.push(head);
        pull.state = 'merged';
        this.put('main', { message: 'Merge', text: this.textOf(head) });
        await this.reached('once it is merged');
      },
      comment: async ({ workspaceId, repository, number }, body) => {
        this.at(workspaceId, repository, number).comments.push(body);
      },
    }),
  );

  private put(branch: string, commit: Commit): string {
    const name = `${branch.replaceAll('/', '_')}_${this.commits.size + 1}`;

    this.commits.set(name, commit);
    this.heads.set(branch, name);

    return name;
  }

  private added(branch: string): ConfigPull {
    const number = this.pulls.length + 1;
    // Its id is not its number.
    const pull: ConfigPull = {
      number,
      hostId: 1_000 + number,
      branch,
      state: 'open',
      comments: [],
    };

    this.pulls.push(pull);

    return pull;
  }

  private messageOf(commit: string): string {
    return this.commits.get(commit)?.message ?? '';
  }

  private at(
    workspace: WorkspaceId,
    repository: Repository,
    number: number,
  ): ConfigPull {
    this.here(workspace, repository);

    const pull = this.pulls.find((each) => each.number === number);

    if (!pull) {
      throw new UpstreamError(
        'GitHub',
        `no pull request ${number}`,
        404,
        false,
      );
    }

    return pull;
  }

  // It has one repository, of one workspace, and answers for no other.
  private here(workspace: WorkspaceId, repository: Repository): void {
    if (
      !workspace.equals(STATION_VIEW.workspaceId) ||
      repository.value !== REPOSITORY
    ) {
      throw new Error(`no ${repository.value} for ${workspace.value}`);
    }
  }
}
