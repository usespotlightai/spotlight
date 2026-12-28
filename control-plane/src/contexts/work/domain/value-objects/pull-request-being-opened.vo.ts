import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { Branch } from '@work/domain/value-objects/branch.vo';

const MOST_MS = 2 * 60_000;

interface Begun {
  readonly workspaceId: WorkspaceId;
  readonly repository: Repository;
  readonly branch: Branch;
  readonly since: Date;
}

/** A pull request whose hooks are being asked: a push to its branch meanwhile would add files they are not told about. */
export class PullRequestBeingOpened {
  private constructor(
    readonly workspaceId: WorkspaceId,
    readonly repository: Repository,
    readonly branch: Branch,
    readonly since: Date,
  ) {}

  static begun(input: Begun): PullRequestBeingOpened {
    return new PullRequestBeingOpened(
      input.workspaceId,
      input.repository,
      input.branch,
      input.since,
    );
  }

  static rehydrate(input: Begun): PullRequestBeingOpened {
    return PullRequestBeingOpened.begun(input);
  }

  /** The time at or before which an opening that began no longer holds pushes, in case its end was never written. */
  static outdatedBefore(now: Date): Date {
    return new Date(now.getTime() - MOST_MS);
  }

  holdsPushesAt(now: Date): boolean {
    return (
      this.since.getTime() >
      PullRequestBeingOpened.outdatedBefore(now).getTime()
    );
  }
}
