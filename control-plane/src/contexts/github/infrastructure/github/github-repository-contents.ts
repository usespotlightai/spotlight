import { BranchTakenError } from '@github/application/errors/branch-taken.error';
import { RepositoryFileUnwritableError } from '@github/application/errors/repository-file-unwritable.error';
import { RepositoryFolderTooLargeError } from '@github/application/errors/repository-folder-too-large.error';
import { RepositoryUnreachableError } from '@github/application/errors/repository-unreachable.error';
import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import type {
  BranchHead,
  CommitMark,
  RepositoryCommit,
  RepositoryContentsPort,
  RepositoryFileContent,
  RepositoryFileDto,
  RepositoryFolderFile,
  RepositoryHead,
  RepositoryPath,
} from '@github/application/ports/repository-contents.port';
import {
  answered,
  call,
  sending,
} from '@github/infrastructure/github/github.rest';
import {
  inTurns,
  RecentReads,
} from '@github/infrastructure/github/recent-reads';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const NOT_FOUND = 404;

const FORBIDDEN = 403;

const UNPROCESSABLE = 422;

const FILE_MODE = '100644';

const SYMLINK_MODE = '120000';

// Blob reads in flight at once for one folder: GitHub limits a burst of concurrent calls on top of the hourly allowance.
const READS_AT_ONCE = 8;

// What the reads kept in memory may hold, in characters of text.
const KEPT_TEXT = 32 * 1024 * 1024;

// A commit or blob named by its full hash, which no push can move.
const FIXED = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

interface FileAtCommit {
  readonly content: string;
  readonly blobSha: string;
}

interface TreeEntry {
  readonly path?: string;
  readonly mode?: string;
  readonly type?: string;
  readonly sha?: string;
}

interface Tree {
  readonly tree?: TreeEntry[];
  readonly truncated?: boolean;
}

interface ListedTree {
  readonly entries: readonly TreeEntry[];
  // GitHub left the rest out.
  readonly isCut: boolean;
}

interface Ref {
  readonly object?: Sha;
}

interface Contents {
  readonly type?: string;
  readonly name?: string;
  readonly path?: string;
  readonly encoding?: string;
  readonly content?: string;
  readonly sha?: string;
}

interface Sha {
  readonly sha?: string;
}

interface BlobContents {
  readonly content: string;
}

interface Commit {
  readonly tree?: Sha;
  readonly parents?: readonly Sha[];
  readonly message?: string;
}

// The mark as the commit on that parent with that tree carries it.
const lineOf = (
  { line, sealed }: CommitMark,
  parent: string | undefined,
  tree: string | undefined,
): string => (sealed ? `${line} ${parent ?? ''} ${tree ?? ''}` : line);

const messageOf = (
  { message, mark, base }: RepositoryCommit,
  tree: string,
): string =>
  mark === null ? message : `${message}\n\n${lineOf(mark, base, tree)}`;

const carries = (
  { message, parents, tree }: Commit,
  mark: CommitMark,
): boolean =>
  (message ?? '')
    .trimEnd()
    .endsWith(`\n${lineOf(mark, firstOf(parents ?? [])?.sha, tree?.sha)}`);

const decoded = (base64: string): string =>
  Buffer.from(base64, 'base64').toString('utf8');

const shaOf = (answer: Sha, operation: string): string => {
  if (!nonEmpty(answer.sha)) {
    throw new UpstreamError(operation, 'GitHub answered without a sha');
  }

  return answer.sha;
};

const pathIn = (path: string): string =>
  path.split('/').map(encodeURIComponent).join('/');

// An entry costs its path and hash, plus what a JavaScript object of four fields costs beside them.
const ENTRY_COST = 160;

const sizeOfTree = (tree: readonly TreeEntry[]): number =>
  tree.reduce((size, each) => size + (each.path?.length ?? 0) + ENTRY_COST, 0);

// Only the fields a listing uses are kept: GitHub's answer also names each entry's size and API URL.
const keptOf = ({ path, mode, type, sha }: TreeEntry): TreeEntry => ({
  path,
  mode,
  type,
  sha,
});

export class GitHubRepositoryContents implements RepositoryContentsPort {
  // Keyed by workspace as well, so a read one installation could make never answers another.
  readonly #blobs = new RecentReads<string>(KEPT_TEXT, (text) => text.length);

  readonly #trees = new RecentReads<ListedTree>(KEPT_TEXT, ({ entries }) =>
    sizeOfTree(entries),
  );

  readonly #files = new RecentReads<FileAtCommit | null>(
    KEPT_TEXT,
    (file) => file?.content.length ?? 0,
  );

  constructor(private readonly access: RepositoryAccessPort) {}

  async fileAt(
    workspaceId: WorkspaceId,
    repository: Repository,
    path: string,
    ref?: string,
  ): Promise<RepositoryFileDto | null> {
    const token = await this.tokenFor(workspaceId);
    const defaultBranch = await this.defaultBranch(repository, token);
    const commit = shaOf(
      await answered<Sha>(
        await call(
          `${this.at(repository)}/commits/${encodeURIComponent(ref ?? defaultBranch)}`,
          token,
        ),
        `GitHub would not return the latest commit of ${ref ?? defaultBranch} in ${repository.value}`,
      ),
      'reading a commit',
    );
    const key = `${workspaceId.value}:${repository.value}@${commit}:${path}`;

    // Read once into a local: a file too large to keep is not kept, and must not read as missing.
    let file = this.#files.get(key);

    if (file === undefined) {
      file = await this.readFile(workspaceId, repository, path, commit, token);
      this.#files.set(key, file);
    }

    return file ? { ...file, commit, defaultBranch } : null;
  }

  private async readFile(
    workspaceId: WorkspaceId,
    repository: Repository,
    path: string,
    commit: string,
    token: string,
  ): Promise<FileAtCommit | null> {
    const response = await call(
      `${this.at(repository)}/contents/${pathIn(path)}?ref=${commit}`,
      token,
    );

    if (response.status === NOT_FOUND) {
      return null;
    }

    const found = await answered<Contents>(
      response,
      `GitHub would not return ${path} in ${repository.value}`,
    );

    if (
      found.type === 'symlink' ||
      (nonEmpty(found.path) && found.path !== path)
    ) {
      throw new RepositoryFileUnwritableError(path);
    }
    if (found.type !== 'file' || !nonEmpty(found.sha)) {
      return null;
    }

    const content =
      found.encoding === 'base64' && found.content !== undefined
        ? decoded(found.content)
        : await this.blob(repository, found.sha, token, workspaceId);

    return { content, blobSha: found.sha };
  }

  async headOf(
    workspaceId: WorkspaceId,
    repository: Repository,
  ): Promise<RepositoryHead> {
    const token = await this.tokenFor(workspaceId);
    const defaultBranch = await this.defaultBranch(repository, token);
    const commit = shaOf(
      await answered<Sha>(
        await call(
          `${this.at(repository)}/commits/${encodeURIComponent(defaultBranch)}`,
          token,
        ),
        `GitHub would not return the latest commit of ${defaultBranch} in ${repository.value}`,
      ),
      'reading a commit',
    );

    return { commit, defaultBranch };
  }

  async filesIn(
    workspaceId: WorkspaceId,
    repository: Repository,
    directory: string,
    ref: string,
  ): Promise<readonly RepositoryFolderFile[]> {
    const token = await this.tokenFor(workspaceId);
    const response = await call(
      `${this.at(repository)}/contents/${pathIn(directory)}?ref=${encodeURIComponent(ref)}`,
      token,
    );

    if (response.status === NOT_FOUND) {
      return [];
    }

    const found = await answered<Contents | Contents[]>(
      response,
      `GitHub would not list ${directory} in ${repository.value}`,
    );

    if (!Array.isArray(found)) {
      return [];
    }

    return inTurns(
      found.filter(({ type, name }) => type !== 'dir' && nonEmpty(name)),
      READS_AT_ONCE,
      async ({ type, name, sha }) => ({
        name: name ?? '',
        content:
          type === 'file' && nonEmpty(sha)
            ? await this.blob(repository, sha, token, workspaceId)
            : null,
      }),
    );
  }

  async filesUnder(
    workspaceId: WorkspaceId,
    repository: Repository,
    directory: string,
    ref: string,
    limit?: number,
  ): Promise<readonly RepositoryFileContent[]> {
    const token = await this.tokenFor(workspaceId);
    const prefix = directory ? `${directory}/` : '';
    const found = await this.treeAt(workspaceId, repository, ref, token);
    const files = (found?.entries ?? []).flatMap(({ type, mode, path, sha }) =>
      type === 'blob' &&
      mode === FILE_MODE &&
      nonEmpty(path) &&
      path.startsWith(prefix) &&
      nonEmpty(sha)
        ? [{ path, sha }]
        : [],
    );

    if (limit !== undefined && files.length > limit) {
      throw new RepositoryFolderTooLargeError(directory, files.length, limit);
    }

    return inTurns(files, READS_AT_ONCE, async ({ path, sha }) => ({
      path,
      content: await this.blob(repository, sha, token, workspaceId),
    }));
  }

  // The whole tree at a commit, read once per commit: a tree named by a commit's hash never changes.
  private async treeAt(
    workspaceId: WorkspaceId,
    repository: Repository,
    ref: string,
    token: string,
  ): Promise<ListedTree | null> {
    const key = `${workspaceId.value}:${repository.value}@${ref}`;
    const kept = this.#trees.get(key);

    if (kept) {
      return kept;
    }

    const response = await call(
      `${this.at(repository)}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
      token,
    );

    if (response.status === NOT_FOUND) {
      return null;
    }

    const { tree = [], truncated = false } = await answered<Tree>(
      response,
      `GitHub would not list the files of ${repository.value} at ${ref}`,
    );
    const listed = { entries: tree.map(keptOf), isCut: truncated };

    if (FIXED.test(ref)) {
      this.#trees.set(key, listed);
    }

    return listed;
  }

  async pathsAt(
    workspaceId: WorkspaceId,
    repository: Repository,
    ref: string,
  ): Promise<readonly RepositoryPath[] | null> {
    const token = await this.tokenFor(workspaceId);
    const found = await this.treeAt(workspaceId, repository, ref, token);

    return found === null || found.isCut
      ? null
      : found.entries.flatMap(({ path, mode }) =>
          nonEmpty(path) ? [{ path, isLink: mode === SYMLINK_MODE }] : [],
        );
  }

  async committed(
    workspaceId: WorkspaceId,
    repository: Repository,
    commit: RepositoryCommit,
    keep?: (commit: string) => Promise<void>,
  ): Promise<string> {
    const token = await this.tokenFor(workspaceId);
    const base = await answered<Commit>(
      await call(`${this.at(repository)}/git/commits/${commit.base}`, token),
      `GitHub would not return commit ${commit.base}`,
    );
    const baseTree = shaOf(base.tree ?? {}, 'reading the base tree');
    const tree: {
      path: string;
      mode: string;
      type: 'blob';
      sha: string | null;
    }[] = [];

    for (const file of commit.files) {
      const mode = await this.modeOf(repository, baseTree, file.path, token);

      if (mode === SYMLINK_MODE) {
        throw new RepositoryFileUnwritableError(file.path);
      }

      tree.push({
        path: file.path,
        mode: mode ?? FILE_MODE,
        type: 'blob',
        sha: shaOf(
          await answered<Sha>(
            await call(
              `${this.at(repository)}/git/blobs`,
              token,
              sending({ content: file.content, encoding: 'utf-8' }),
            ),
            `GitHub would not store ${file.path}`,
          ),
          'writing a blob',
        ),
      });
    }

    for (const path of commit.deleting) {
      tree.push({ path, mode: FILE_MODE, type: 'blob', sha: null });
    }

    const written = shaOf(
      await answered<Sha>(
        await call(
          `${this.at(repository)}/git/trees`,
          token,
          sending({ base_tree: baseTree, tree }),
        ),
        'GitHub would not store the changed tree',
      ),
      'writing a tree',
    );
    const committed = shaOf(
      await answered<Sha>(
        await call(
          `${this.at(repository)}/git/commits`,
          token,
          sending({
            message: messageOf(commit, written),
            tree: written,
            parents: [commit.base],
          }),
        ),
        'GitHub would not store the commit',
      ),
      'writing a commit',
    );

    await keep?.(committed);
    await this.pointed(repository, commit, committed, token);

    return committed;
  }

  private async modeOf(
    repository: Repository,
    rootTree: string,
    path: string,
    token: string,
  ): Promise<string | null> {
    let tree = rootTree;
    const steps = path.split('/');

    for (const [at, step] of steps.entries()) {
      const listed = await answered<Tree>(
        await call(`${this.at(repository)}/git/trees/${tree}`, token),
        `GitHub would not list the tree containing ${path}`,
      );
      const entry = (listed.tree ?? []).find((each) => each.path === step);

      if (!nonEmpty(entry?.sha)) {
        return null;
      }
      if (at === steps.length - 1) {
        return entry.mode ?? null;
      }
      if (entry.type !== 'tree') {
        return null;
      }

      tree = entry.sha;
    }

    return null;
  }

  async tipOf(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
  ): Promise<string | null> {
    return (
      (await this.head(repository, branch, await this.tokenFor(workspaceId)))
        ?.object?.sha ?? null
    );
  }

  async headOfBranch(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
    mark: CommitMark,
  ): Promise<BranchHead | null> {
    const token = await this.tokenFor(workspaceId);
    const commit = (await this.head(repository, branch, token))?.object?.sha;

    return nonEmpty(commit)
      ? {
          commit,
          isMarked: await this.marked(repository, commit, mark, token),
        }
      : null;
  }

  private async head(
    repository: Repository,
    branch: string,
    token: string,
  ): Promise<Ref | null> {
    const response = await call(
      `${this.at(repository)}/git/ref/heads/${pathIn(branch)}`,
      token,
    );

    if (response.status === NOT_FOUND) {
      return null;
    }

    return answered<Ref>(
      response,
      `GitHub would not return the latest commit of ${branch}`,
    );
  }

  private async pointed(
    repository: Repository,
    commit: RepositoryCommit,
    sha: string,
    token: string,
  ): Promise<void> {
    const { branch } = commit;
    const created = await call(
      `${this.at(repository)}/git/refs`,
      token,
      sending({ ref: `refs/heads/${branch}`, sha }),
    );

    if (created.status !== UNPROCESSABLE) {
      await answered(created, `GitHub would not create branch ${branch}`);
      return;
    }

    const head = (
      await answered<Ref>(
        await call(
          `${this.at(repository)}/git/ref/heads/${pathIn(branch)}`,
          token,
        ),
        `GitHub would not return the latest commit of ${branch}`,
      )
    ).object?.sha;

    if (
      head !== commit.base &&
      head !== commit.replacing &&
      !(await this.marked(repository, head, commit.mark, token))
    ) {
      throw new BranchTakenError(branch);
    }

    await answered(
      await call(
        `${this.at(repository)}/git/refs/heads/${pathIn(branch)}`,
        token,
        { method: 'PATCH', body: JSON.stringify({ sha, force: true }) },
      ),
      `GitHub would not update branch ${branch}`,
    );
  }

  private async marked(
    repository: Repository,
    head: string | undefined,
    mark: CommitMark | null,
    token: string,
  ): Promise<boolean> {
    if (mark === null || !nonEmpty(head)) {
      return false;
    }

    const found = await answered<Commit>(
      await call(`${this.at(repository)}/git/commits/${head}`, token),
      `GitHub would not return commit ${head}`,
    );

    return carries(found, mark);
  }

  private async blob(
    repository: Repository,
    sha: string,
    token: string,
    workspaceId: WorkspaceId,
  ): Promise<string> {
    const key = `${workspaceId.value}:${repository.value}#${sha}`;
    const kept = this.#blobs.get(key);

    if (kept !== undefined) {
      return kept;
    }

    const found = decoded(
      (
        await answered<BlobContents>(
          await call(`${this.at(repository)}/git/blobs/${sha}`, token),
          `GitHub would not return blob ${sha}`,
        )
      ).content,
    );

    this.#blobs.set(key, found);

    return found;
  }

  private async defaultBranch(
    repository: Repository,
    token: string,
  ): Promise<string> {
    const response = await call(this.at(repository), token);

    if (response.status === NOT_FOUND || response.status === FORBIDDEN) {
      // A refusal for the rate limit says nothing of access: it is thrown as the limit, to try again once it resets.
      await answered(
        response,
        `GitHub would not return ${repository.value}`,
      ).catch((error: unknown) => {
        if (error instanceof UpstreamLimitError) {
          throw error;
        }
      });

      throw new RepositoryUnreachableError(repository.value);
    }

    const found = await answered<{ default_branch: string }>(
      response,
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
