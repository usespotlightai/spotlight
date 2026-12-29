import { BranchTakenError } from '@github/application/errors/branch-taken.error';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import type {
  CommitMark,
  RepositoryContentsPort,
} from '@github/application/ports/repository-contents.port';
import type {
  DraftedPullRequest,
  MemoryPullRequestDraft,
  MemoryPullRequestState,
  MemoryPullRequestsPort,
} from '@memory/application/ports/memory-pull-requests.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/** The same text, whichever way its lines end: a checkout may have changed that before the apply that sent it. */
const sameText = (one: string, other: string): boolean =>
  one.replaceAll('\r\n', '\n') === other.replaceAll('\r\n', '\n');

const markOf = (line: string): CommitMark => ({ line, sealed: false });

export class MemoryPullRequests implements MemoryPullRequestsPort {
  constructor(
    private readonly contents: RepositoryContentsPort,
    private readonly pullRequests: PullRequestPort,
  ) {}

  async draft(draft: MemoryPullRequestDraft): Promise<DraftedPullRequest> {
    const { workspaceId, repository, branch, expected } = draft;
    const newest = await this.pullRequests.newestFromBranch(
      workspaceId,
      repository,
      branch,
    );

    if (expected !== null && newest?.number !== expected) {
      throw new InconsistentStateError(
        'memory pull request',
        `expected pull request ${expected} from ${branch}, which the code host does not have`,
      );
    }

    if (newest && newest.state !== 'open') {
      return {
        kind: 'settled',
        number: newest.number,
        url: newest.url.value,
        merged: newest.state === 'merged',
        carried: await this.carried(draft, newest.number),
      };
    }

    const open = newest
      ? { number: newest.number, url: newest.url.value }
      : null;
    const head = await this.contents.headOf(workspaceId, repository);
    const changed = await this.changed(draft, head.commit);

    if (changed.paths.length > 0) {
      return (await this.heldByAPerson(
        workspaceId,
        repository,
        branch,
        draft.mark,
      ))
        ? { kind: 'held', pullRequest: open }
        : { kind: 'changed', ...changed };
    }

    try {
      await this.contents.committed(workspaceId, repository, {
        branch,
        base: head.commit,
        replacing: null,
        message: draft.title,
        files: draft.files.flatMap((each) =>
          each.content === null
            ? []
            : [{ path: each.path, content: each.content }],
        ),
        deleting: draft.files.flatMap((each) =>
          each.content === null ? [each.path] : [],
        ),
        mark: markOf(draft.mark),
      });
    } catch (error) {
      if (error instanceof BranchTakenError) {
        return { kind: 'held', pullRequest: open };
      }
      throw error;
    }

    if (open && newest) {
      await this.pullRequests.edit({
        workspaceId,
        pullRequest: newest.url,
        title: draft.title,
        body: draft.body,
      });

      return { kind: 'drafted', ...open };
    }

    const opened = await this.pullRequests.open({
      workspaceId,
      repository,
      branch,
      base: head.defaultBranch,
      title: draft.title,
      body: draft.body,
    });

    return { kind: 'drafted', number: opened.number, url: opened.url };
  }

  async heldByAPerson(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
    mark: string,
  ): Promise<boolean> {
    const head = await this.contents.headOfBranch(
      workspaceId,
      repository,
      branch,
      markOf(mark),
    );

    return head?.isMarked === false;
  }

  /** The files the draft deletes that the commit it is written on no longer holds with the text decided on. */
  private async changed(
    { workspaceId, repository, files }: MemoryPullRequestDraft,
    commit: string,
  ): Promise<{ paths: string[]; gone: string[] }> {
    const paths: string[] = [];
    const gone: string[] = [];

    for (const file of files) {
      if (file.content !== null) {
        continue;
      }

      const found = await this.contents.fileAt(
        workspaceId,
        repository,
        file.path,
        commit,
      );

      if (!found) {
        gone.push(file.path);
      }
      if (!found || !sameText(found.content, file.holding)) {
        paths.push(file.path);
      }
    }

    return { paths, gone };
  }

  /** The files of the draft the pull request's last commit held as the draft writes them. */
  private async carried(
    draft: MemoryPullRequestDraft,
    number: number,
  ): Promise<string[]> {
    const { workspaceId, repository } = draft;
    const { head } = await this.pullRequests.statusOf({
      workspaceId,
      repository,
      number,
    });

    if (head === null) {
      return [];
    }

    const carried: string[] = [];

    for (const file of draft.files) {
      const found = await this.contents.fileAt(
        workspaceId,
        repository,
        file.path,
        head,
      );

      if ((found?.content ?? null) === file.content) {
        carried.push(file.path);
      }
    }

    return carried;
  }

  async stateOf(
    workspaceId: WorkspaceId,
    repository: Repository,
    number: number,
  ): Promise<MemoryPullRequestState> {
    return (
      await this.pullRequests.statusOf({ workspaceId, repository, number })
    ).state;
  }

  async newestFrom(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
  ): ReturnType<MemoryPullRequestsPort['newestFrom']> {
    const newest = await this.pullRequests.newestFromBranch(
      workspaceId,
      repository,
      branch,
    );

    return (
      newest && {
        number: newest.number,
        url: newest.url.value,
        state: newest.state,
      }
    );
  }

  async closeOpenFrom(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
  ): Promise<void> {
    const newest = await this.newestFrom(workspaceId, repository, branch);

    if (newest?.state === 'open') {
      await this.close(workspaceId, repository, newest.number);
    }
  }

  async comment(
    workspaceId: WorkspaceId,
    repository: Repository,
    number: number,
    body: string,
  ): Promise<void> {
    await this.pullRequests.comment({ workspaceId, repository, number }, body);
  }

  async close(
    workspaceId: WorkspaceId,
    repository: Repository,
    number: number,
  ): Promise<void> {
    await this.pullRequests.close({ workspaceId, repository, number });
  }
}
