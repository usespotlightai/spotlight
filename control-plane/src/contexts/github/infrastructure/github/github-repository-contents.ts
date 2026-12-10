import { BranchTakenError } from '@github/application/errors/branch-taken.error';
import { RepositoryFileUnwritableError } from '@github/application/errors/repository-file-unwritable.error';
import { RepositoryUnreachableError } from '@github/application/errors/repository-unreachable.error';
import type { RepositoryAccessPort } from '@github/application/ports/repository-access.port';
import type {
  RepositoryCommit,
  RepositoryContentsPort,
  RepositoryFileContent,
  RepositoryFileDto,
  RepositoryFolderFile,
  RepositoryHead,
} from '@github/application/ports/repository-contents.port';
import {
  answered,
  call,
  sending,
} from '@github/infrastructure/github/github.rest';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const NOT_FOUND = 404;

const FORBIDDEN = 403;

const UNPROCESSABLE = 422;

const FILE_MODE = '100644';

const SYMLINK_MODE = '120000';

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
  readonly message?: string;
}

const messageOf = (commit: RepositoryCommit): string =>
  commit.mark === null ? commit.message : `${commit.message}\n\n${commit.mark}`;

const carries = (message: string | undefined, mark: string | null): boolean =>
  mark !== null && (message ?? '').trimEnd().endsWith(`\n${mark}`);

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

export class GitHubRepositoryContents implements RepositoryContentsPort {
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
        : await this.blob(repository, found.sha, token);

    return { content, blobSha: found.sha, commit, defaultBranch };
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

    return Promise.all(
      found.flatMap(({ type, name, sha }) =>
        type === 'dir' || !nonEmpty(name)
          ? []
          : [
              (async () => ({
                name,
                content:
                  type === 'file' && nonEmpty(sha)
                    ? await this.blob(repository, sha, token)
                    : null,
              }))(),
            ],
      ),
    );
  }

  async filesUnder(
    workspaceId: WorkspaceId,
    repository: Repository,
    directory: string,
    ref: string,
  ): Promise<readonly RepositoryFileContent[]> {
    const token = await this.tokenFor(workspaceId);
    const response = await call(
      `${this.at(repository)}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
      token,
    );

    if (response.status === NOT_FOUND) {
      return [];
    }

    const found = await answered<Tree>(
      response,
      `GitHub would not list the files of ${repository.value} at ${ref}`,
    );
    const prefix = directory ? `${directory}/` : '';

    return Promise.all(
      (found.tree ?? []).flatMap(({ type, mode, path, sha }) =>
        type === 'blob' &&
        mode === FILE_MODE &&
        path?.startsWith(prefix) &&
        nonEmpty(sha)
          ? [
              (async () => ({
                path,
                content: await this.blob(repository, sha, token),
              }))(),
            ]
          : [],
      ),
    );
  }

  async pathsAt(
    workspaceId: WorkspaceId,
    repository: Repository,
    ref: string,
  ): Promise<readonly string[] | null> {
    const token = await this.tokenFor(workspaceId);
    const response = await call(
      `${this.at(repository)}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
      token,
    );

    if (response.status === NOT_FOUND) {
      return null;
    }

    const found = await answered<Tree>(
      response,
      `GitHub would not list the paths of ${repository.value} at ${ref}`,
    );

    return found.truncated
      ? null
      : (found.tree ?? []).flatMap((each) =>
          nonEmpty(each.path) ? [each.path] : [],
        );
  }

  async committed(
    workspaceId: WorkspaceId,
    repository: Repository,
    commit: RepositoryCommit,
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
            message: messageOf(commit),
            tree: written,
            parents: [commit.base],
          }),
        ),
        'GitHub would not store the commit',
      ),
      'writing a commit',
    );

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

  async headCarries(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
    mark: string,
  ): Promise<boolean | null> {
    const token = await this.tokenFor(workspaceId);
    const response = await call(
      `${this.at(repository)}/git/ref/heads/${pathIn(branch)}`,
      token,
    );

    if (response.status === NOT_FOUND) {
      return null;
    }

    const head = (
      await answered<Ref>(
        response,
        `GitHub would not return the latest commit of ${branch}`,
      )
    ).object?.sha;

    return this.marked(repository, head, mark, token);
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
    mark: string | null,
    token: string,
  ): Promise<boolean> {
    if (mark === null || !nonEmpty(head)) {
      return false;
    }

    const found = await answered<Commit>(
      await call(`${this.at(repository)}/git/commits/${head}`, token),
      `GitHub would not return commit ${head}`,
    );

    return carries(found.message, mark);
  }

  private async blob(
    repository: Repository,
    sha: string,
    token: string,
  ): Promise<string> {
    const found = await answered<BlobContents>(
      await call(`${this.at(repository)}/git/blobs/${sha}`, token),
      `GitHub would not return blob ${sha}`,
    );

    return decoded(found.content);
  }

  private async defaultBranch(
    repository: Repository,
    token: string,
  ): Promise<string> {
    const response = await call(this.at(repository), token);

    if (response.status === NOT_FOUND || response.status === FORBIDDEN) {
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
