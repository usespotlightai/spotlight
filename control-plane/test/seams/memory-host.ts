// A code host for the memory oracles: one repository, its main branch, and the pull requests Spotlight opens in it.
import { BranchTakenError } from '@github/application/errors/branch-taken.error';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { RepositoryContentsPort } from '@github/application/ports/repository-contents.port';
import { MemoryPullRequests } from '@memory/infrastructure/acl/memory-pull-requests.adapter';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const HANDBOOK = 'acme/handbook';
export const HOST_WORKSPACE = WorkspaceId.of('ws_1');

type Files = Readonly<Record<string, string>>;

interface HostedPull {
  readonly number: number;
  readonly url: string;
  readonly branch: string;
  title: string | null;
  body: string | null;
  state: 'open' | 'merged' | 'closed';
  readonly comments: string[];
}

interface Commit {
  readonly message: string;
  readonly files: Files;
  // The main branch it was written on.
  readonly on: Files;
}

export interface MemoryHost {
  readonly port: MemoryPullRequests;
  readonly pulls: readonly HostedPull[];
  readonly main: Files;
  // The files a pull request adds or changes, with their text, and those it deletes, with none.
  readonly changesOf: (
    pull: HostedPull,
  ) => Readonly<Record<string, string | null>>;
  // The main branch a pull request was last written on.
  readonly writtenOn: (pull: HostedPull) => Files;
  // A person commits to the main branch.
  readonly committed: (files: Files) => void;
  // A person pushes a commit of their own to its branch, which changes no file here.
  readonly pushedTo: (pull: HostedPull) => void;
  // Whether its newest commit is a person's.
  readonly isPushedTo: (pull: HostedPull) => boolean;
  // A person merges it. The host refuses when the main branch changed or moved a file it changes too.
  readonly merged: (pull: HostedPull) => boolean;
}

// The commit message of a person.
const PERSONS = 'Fix a typo elsewhere';

const nameIn = (path: string): string => path.split('/').pop() ?? path;

const without = (files: Files, path: string): Files =>
  Object.fromEntries(Object.entries(files).filter(([each]) => each !== path));

export const memoryHost = (
  begun: Files,
  // Awaited before a commit is written, and once a pull request is opened or edited.
  reached: (point: 'commit' | 'written') => Promise<void> = async () =>
    undefined,
): MemoryHost => {
  // Every commit by its name, and the newest of each branch.
  const commits = new Map<string, Commit>([
    ['main_1', { message: 'Initial', files: begun, on: {} }],
  ]);
  const branches = new Map<string, string>([['main', 'main_1']]);
  const pulls: HostedPull[] = [];

  const commitAt = (name: string): Commit => {
    const commit = commits.get(name);

    if (!commit) {
      throw new Error(`no commit ${name}`);
    }

    return commit;
  };
  const newestOn = (branch: string): string => {
    const name = branches.get(branch);

    return name ?? `none on ${branch}`;
  };
  const main = (): Files => commitAt(newestOn('main')).files;
  const headOf = (pull: HostedPull): Commit => commitAt(newestOn(pull.branch));
  const put = (branch: string, commit: Commit): string => {
    const name = `${branch}_${commits.size + 1}`;

    commits.set(name, commit);
    branches.set(branch, name);

    return name;
  };
  // It has one repository, of one workspace, and answers for no other.
  const here = (
    workspace: WorkspaceId,
    repository: Repository | null,
  ): void => {
    if (!workspace.equals(HOST_WORKSPACE) || repository?.value !== HANDBOOK) {
      throw new Error(`no ${repository?.value} for ${workspace.value}`);
    }
  };
  const snapshotOf = (pull: HostedPull) =>
    partial<
      NonNullable<Awaited<ReturnType<PullRequestPort['newestFromBranch']>>>
    >({
      url: PullRequestUrl.of(pull.url),
      number: pull.number,
      branch: pull.branch,
      state: pull.state,
    });
  const the = (holds: (pull: HostedPull) => boolean): HostedPull => {
    const pull = pulls.find(holds);

    if (!pull) {
      throw new Error('no such pull request');
    }

    return pull;
  };

  const contents = partial<RepositoryContentsPort>({
    headOf: async (workspace, repository) => {
      here(workspace, repository);

      return { commit: newestOn('main'), defaultBranch: 'main' };
    },
    headOfBranch: async (workspace, repository, branch, mark) => {
      here(workspace, repository);

      return branches.has(branch)
        ? {
            commit: newestOn(branch),
            isMarked: commitAt(newestOn(branch)).message.endsWith(
              `\n${mark.line}`,
            ),
          }
        : null;
    },
    fileAt: async (workspace, repository, path, ref) => {
      here(workspace, repository);

      const commit = ref ?? newestOn('main');
      const { files } = commitAt(commit);
      const content = files[path];

      return path in files
        ? {
            content,
            blobSha: `blob of ${content}`,
            commit,
            defaultBranch: 'main',
          }
        : null;
    },
    committed: async (workspace, repository, commit) => {
      here(workspace, repository);
      await reached('commit');

      const { mark } = commit;

      if (mark === null || !nonEmpty(mark.line)) {
        throw new Error('a commit nobody could tell from that of a person');
      }

      const on = commitAt(commit.base).files;

      // GitHub refuses a tree that deletes a file its base does not have.
      if (commit.deleting.some((path) => !(path in on))) {
        throw new Error('GitHub would not store the changed tree');
      }
      if (
        branches.has(commit.branch) &&
        !commitAt(newestOn(commit.branch)).message.endsWith(`\n${mark.line}`)
      ) {
        throw new BranchTakenError(commit.branch);
      }

      return put(commit.branch, {
        message: `${commit.message}\n\n${mark.line}`,
        on,
        files: commit.deleting.reduce(without, {
          ...on,
          ...Object.fromEntries(
            commit.files.map((each) => [each.path, each.content]),
          ),
        }),
      });
    },
  });
  const pullRequests = partial<PullRequestPort>({
    newestFromBranch: async (workspace, repository, branch) => {
      here(workspace, repository);

      const newest = pulls.filter((each) => each.branch === branch).pop();

      return newest ? snapshotOf(newest) : null;
    },
    open: async ({ workspaceId, repository, branch, base, title, body }) => {
      here(workspaceId, repository);

      if (
        base !== 'main' ||
        pulls.some((each) => each.branch === branch && each.state === 'open')
      ) {
        throw new Error('A pull request already exists for this branch');
      }

      const number = pulls.length + 1;
      const url = `https://github.com/${HANDBOOK}/pull/${number}`;

      pulls.push({
        number,
        url,
        branch,
        title,
        body,
        state: 'open',
        comments: [],
      });
      await reached('written');

      // Its id is not its number.
      return { number, url, id: 1_000 + number, repository: HANDBOOK };
    },
    edit: async ({ workspaceId, pullRequest, title, body }) => {
      const pull = the((each) => each.url === pullRequest.value);

      here(workspaceId, pullRequest.repository);
      pull.title = title;
      pull.body = body;
      await reached('written');
    },
    statusOf: async ({ workspaceId, repository, number }) => {
      here(workspaceId, repository);

      const pull = the((each) => each.number === number);

      return {
        state: pull.state,
        closedAt: null,
        gitHubId: null,
        mergeCommit: null,
        head: newestOn(pull.branch),
      };
    },
    comment: async ({ workspaceId, repository, number }, body) => {
      here(workspaceId, repository);
      the((each) => each.number === number).comments.push(body);
    },
    close: async ({ workspaceId, repository, number }) => {
      here(workspaceId, repository);

      const pull = the((each) => each.number === number);

      if (pull.state === 'open') {
        pull.state = 'closed';
      }

      return null;
    },
  });

  const changesOf: MemoryHost['changesOf'] = (pull) => {
    const { files, on } = headOf(pull);

    return Object.fromEntries([
      ...Object.entries(files).filter(([path, text]) => on[path] !== text),
      ...Object.keys(on)
        .filter((path) => !(path in files))
        .map((path) => [path, null] as const),
    ]);
  };

  return {
    port: new MemoryPullRequests(contents, pullRequests),
    pulls,
    changesOf,
    writtenOn: (pull) => headOf(pull).on,
    get main(): Files {
      return main();
    },
    committed: (files) => {
      put('main', { message: 'Change the memories', files, on: main() });
    },
    pushedTo: (pull) => {
      put(pull.branch, {
        ...headOf(pull),
        message: PERSONS,
      });
    },
    isPushedTo: (pull) => headOf(pull).message === PERSONS,
    merged: (pull) => {
      const { on } = headOf(pull);
      const changes = Object.entries(changesOf(pull));
      // Git follows a file that moved, and does not delete it where it is now.
      const moved = (path: string): boolean =>
        !(path in main()) &&
        Object.keys(main()).some(
          (each) => !(each in on) && nameIn(each) === nameIn(path),
        );

      if (
        pull.state !== 'open' ||
        changes.some(
          ([path, text]) =>
            main()[path] !== on[path] &&
            ((main()[path] ?? null) !== text || moved(path)),
        )
      ) {
        return false;
      }

      const files = changes.reduce<Files>(
        (all, [path, text]) =>
          text === null ? without(all, path) : { ...all, [path]: text },
        main(),
      );

      put('main', { message: 'Merge', files, on: main() });
      pull.state = 'merged';

      return true;
    },
  };
};
