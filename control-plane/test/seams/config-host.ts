import { createHash } from 'node:crypto';

// The code host for the oracles of config pull requests: one repository with the file of a line, behind Spotlight's own adapter.
import { BranchTakenError } from '@github/application/errors/branch-taken.error';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { RepositoryContentsPort } from '@github/application/ports/repository-contents.port';
import type { PullRequestSnapshot } from '@github/domain/aggregates/pull-request.aggregate';
import { STATION_VIEW } from '@replays/application/services/replays.fake-spec';
import { ConfigRepository } from '@replays/infrastructure/acl/config-repository.adapter';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const REPOSITORY = 'acme/platform';

const FILE = 'teams/core/delivery.tf';

export interface ConfigPull {
  readonly number: number;
  readonly hostId: number;
  readonly branch: string;
  state: 'open' | 'closed' | 'merged';
  // When somebody settled it.
  closedAt: Date | null;
  readonly comments: string[];
}

interface Commit {
  readonly message: string;
  readonly text: string;
  readonly parent: string | null;
  // Written by somebody, not by Spotlight.
  readonly isTheirs: boolean;
  // The files it has beside that of the line.
  readonly made?: readonly string[];
}

// What git names by what is in it.
const treeOf = (text: string): string =>
  createHash('sha1').update(text).digest('hex');

export type HostPoint =
  | 'before the file is read'
  | 'before the commit'
  | 'before its branch moves'
  | 'once the commit is on the host'
  | 'before it is opened'
  | 'once it is opened'
  | 'before its state is read'
  | 'before it is merged'
  | 'once it is merged';

// When a person closes or merges a pull request, as GitHub says it.
export const SETTLED_AT = new Date('2026-10-01T09:07:07.000Z');

export class ConfigHost {
  readonly pulls: ConfigPull[] = [];
  // The commit each merge was asked for.
  readonly merges: string[] = [];
  // The commits of somebody that Spotlight wrote over.
  readonly overwritten: string[] = [];
  private readonly commits = new Map<string, Commit>([
    [
      'main_1',
      {
        message: 'Initial',
        text: 'the line\n',
        parent: null,
        isTheirs: true,
      },
    ],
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

  madeBy(commit: string): readonly string[] {
    return this.commits.get(commit)?.made ?? [];
  }

  isTheirs(commit: string): boolean {
    return this.commits.get(commit)?.isTheirs === true;
  }

  // Somebody commits to the branch.
  pushed(branch: string, message: string): void {
    const head = this.headOf(branch);

    if (head !== null) {
      this.put(branch, {
        message,
        text: `${this.textOf(head)}${message}\n`,
        parent: head,
        isTheirs: true,
      });
    }
  }

  // Somebody commits on top of the last commit, and says what that one says.
  repeated(branch: string): void {
    const head = this.commitAt(branch);

    if (head) {
      this.put(branch, {
        ...head.commit,
        parent: head.name,
        isTheirs: true,
      });
    }
  }

  // Somebody changes the last commit itself and forces it onto the branch, with its message as it was.
  amended(branch: string): void {
    const head = this.commitAt(branch);

    if (head) {
      this.put(branch, {
        ...head.commit,
        text: `${head.commit.text}a line of a person\n`,
        isTheirs: true,
      });
    }
  }

  // Somebody settles the open pull request from the branch.
  settled(branch: string, state: 'closed' | 'merged'): void {
    const pull = this.pulls.find(
      (each) => each.branch === branch && each.state === 'open',
    );
    const head = this.commitAt(branch);

    if (pull && head) {
      pull.state = state;
      pull.closedAt = SETTLED_AT;
      if (state === 'merged') {
        this.put('main', { ...head.commit, message: 'Merge' });
      }
    }
  }

  // A pull request that is there already.
  opens(branch: string, text: string): ConfigPull {
    this.put(branch, {
      message: 'As it was opened',
      text,
      parent: this.headOf('main'),
      isTheirs: false,
    });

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
      headOfBranch: async (workspace, repository, branch, mark) => {
        this.here(workspace, repository);

        const head = this.headOf(branch);

        return head === null
          ? null
          : {
              commit: head,
              isMarked: mark.sealed && this.isSealed(head, mark.line),
            };
      },
      committed: async (workspace, repository, commit, keep) => {
        this.here(workspace, repository);
        await this.reached('before the commit');
        this.textOf(commit.base);

        const text = commit.files
          .filter((each) => each.path === FILE)
          .map((each) => each.content)
          .join('');
        const { mark } = commit;

        if (mark === null || !nonEmpty(mark.line) || !mark.sealed) {
          throw new Error('A commit that could not be known again');
        }
        if (!keep) {
          throw new Error('A commit that nobody keeps');
        }

        const written = this.stored(commit.branch, {
          message: `${commit.message}\n\n${mark.line} ${commit.base} ${treeOf(text)}`,
          text,
          parent: commit.base,
          isTheirs: false,
          made: commit.files.flatMap(({ path }) =>
            path === FILE ? [] : [path],
          ),
        });

        await keep(written);
        await this.reached('before its branch moves');

        const head = this.headOf(commit.branch);

        // As GitHub's adapter moves a branch: only from a commit it knows as its own.
        if (
          head !== null &&
          head !== commit.base &&
          head !== commit.replacing &&
          !this.isSealed(head, mark.line)
        ) {
          throw new BranchTakenError(commit.branch);
        }

        if (head !== null && this.isTheirs(head)) {
          this.overwritten.push(head);
        }

        this.heads.set(commit.branch, written);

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
      newestFromBranch: async (workspace, repository, branch) => {
        this.here(workspace, repository);
        await this.reached('before its state is read');

        const newest = firstOf(
          this.pulls.filter((each) => each.branch === branch).reverse(),
        );

        return newest
          ? partial<PullRequestSnapshot>({
              url: PullRequestUrl.of(
                `https://github.com/${REPOSITORY}/pull/${newest.number}`,
              ),
              repository,
              number: newest.number,
              gitHubId: newest.hostId,
              state: newest.state,
              closedAt: newest.closedAt,
            })
          : null;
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
        this.put('main', {
          message: 'Merge',
          text: this.textOf(head),
          parent: head,
          isTheirs: false,
        });
        await this.reached('once it is merged');
      },
      comment: async ({ workspaceId, repository, number }, body) => {
        this.at(workspaceId, repository, number).comments.push(body);
      },
    }),
  );

  // On no branch yet.
  private stored(branch: string, commit: Commit): string {
    const name = `${branch.replaceAll('/', '_')}_${this.commits.size + 1}`;

    this.commits.set(name, commit);

    return name;
  }

  private put(branch: string, commit: Commit): void {
    this.heads.set(branch, this.stored(branch, commit));
  }

  private added(branch: string): ConfigPull {
    const number = this.pulls.length + 1;
    // Its id is not its number.
    const pull: ConfigPull = {
      number,
      hostId: 1_000 + number,
      branch,
      state: 'open',
      closedAt: null,
      comments: [],
    };

    this.pulls.push(pull);

    return pull;
  }

  private commitAt(
    branch: string,
  ): { readonly name: string; readonly commit: Commit } | null {
    const name = this.headOf(branch);
    const commit = name === null ? undefined : this.commits.get(name);

    return name === null || !commit ? null : { name, commit };
  }

  // Its message names the parent and the files it has.
  private isSealed(name: string, mark: string): boolean {
    const commit = this.commits.get(name);

    return (
      commit?.message.endsWith(
        `\n${mark} ${commit.parent ?? ''} ${treeOf(commit.text)}`,
      ) === true
    );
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
