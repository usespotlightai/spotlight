// A code host for the memory oracles: one repository, its main branch, and the pull requests Spotlight opens in it.
import { BranchTakenError } from '@github/application/errors/branch-taken.error';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type { RepositoryContentsPort } from '@github/application/ports/repository-contents.port';
import { MemoryPullRequests } from '@memory/infrastructure/acl/memory-pull-requests.adapter';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';

export const HANDBOOK = 'acme/handbook';

type Files = Readonly<Record<string, string>>;

export interface HostedPull {
  readonly number: number;
  readonly url: string;
  readonly branch: string;
  state: 'open' | 'merged' | 'closed';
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
  // A person merges it. The host refuses when the main branch changed a file it changes too.
  readonly merged: (pull: HostedPull) => boolean;
}

const without = (files: Files, path: string): Files =>
  Object.fromEntries(Object.entries(files).filter(([each]) => each !== path));

export const memoryHost = (
  begun: Files,
  // Awaited before a commit is written, and once a pull request is opened or edited.
  reached: (point: 'commit' | 'written') => Promise<void> = async () =>
    undefined,
): MemoryHost => {
  let main = begun;
  const branches = new Map<string, Commit>();
  const pulls: HostedPull[] = [];

  const headOf = (pull: HostedPull): Commit => {
    const head = branches.get(pull.branch);

    if (!head) {
      throw new Error(`no branch ${pull.branch}`);
    }

    return head;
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
  const numbered = (number: number): HostedPull => {
    const pull = pulls.find((each) => each.number === number);

    if (!pull) {
      throw new Error(`no pull request ${number}`);
    }

    return pull;
  };

  const contents = partial<RepositoryContentsPort>({
    headOf: async () => ({ commit: 'main', defaultBranch: 'main' }),
    headCarries: async (_workspace, _repository, branch, mark) =>
      branches.get(branch)?.message.endsWith(`\n${mark}`) ?? null,
    fileAt: async (_workspace, _repository, path, ref) => {
      const content = branches.get(ref ?? '')?.files[path];

      return content === undefined
        ? null
        : { content, blobSha: 'blob', commit: 'main', defaultBranch: 'main' };
    },
    committed: async (_workspace, _repository, commit) => {
      await reached('commit');

      // GitHub refuses a tree that deletes a file its base does not have.
      if (commit.deleting.some((path) => !(path in main))) {
        throw new Error('GitHub would not store the changed tree');
      }

      const head = branches.get(commit.branch);

      if (head && !head.message.endsWith(`\n${commit.mark}`)) {
        throw new BranchTakenError(commit.branch);
      }

      branches.set(commit.branch, {
        message: `${commit.message}\n\n${commit.mark}`,
        on: main,
        files: commit.deleting.reduce(without, {
          ...main,
          ...Object.fromEntries(
            commit.files.map((each) => [each.path, each.content]),
          ),
        }),
      });

      return commit.branch;
    },
  });
  const pullRequests = partial<PullRequestPort>({
    newestFromBranch: async (_workspace, _repository, branch) => {
      const newest = pulls.filter((each) => each.branch === branch).pop();

      return newest ? snapshotOf(newest) : null;
    },
    open: async ({ branch }) => {
      if (
        pulls.some((each) => each.branch === branch && each.state === 'open')
      ) {
        throw new Error('A pull request already exists for this branch');
      }

      const number = pulls.length + 1;
      const url = `https://github.com/${HANDBOOK}/pull/${number}`;

      pulls.push({ number, url, branch, state: 'open' });
      await reached('written');

      return { number, url, id: number, repository: HANDBOOK };
    },
    edit: () => reached('written'),
    statusOf: async ({ number }) => ({
      state: numbered(number).state,
      closedAt: null,
      gitHubId: null,
      mergeCommit: null,
      head: numbered(number).branch,
    }),
    close: async ({ number }) => {
      const pull = numbered(number);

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
      return main;
    },
    committed: (files) => {
      main = files;
    },
    pushedTo: (pull) => {
      branches.set(pull.branch, {
        ...headOf(pull),
        message: 'Fix a typo elsewhere',
      });
    },
    merged: (pull) => {
      const { on } = headOf(pull);
      const changes = Object.entries(changesOf(pull));

      if (
        pull.state !== 'open' ||
        changes.some(
          ([path, text]) =>
            main[path] !== on[path] && (main[path] ?? null) !== text,
        )
      ) {
        return false;
      }

      main = changes.reduce<Files>(
        (files, [path, text]) =>
          text === null ? without(files, path) : { ...files, [path]: text },
        main,
      );
      pull.state = 'merged';

      return true;
    },
  };
};
