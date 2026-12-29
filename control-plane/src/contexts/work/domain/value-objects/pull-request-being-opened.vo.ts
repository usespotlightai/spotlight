import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { LONGEST_OPENING_MS } from '@work/domain/services/longest-opening';
import type { Branch } from '@work/domain/value-objects/branch.vo';

const MINUTE_MS = 60_000;

const MOST_MS = Math.ceil(LONGEST_OPENING_MS / MINUTE_MS) * MINUTE_MS;

interface Begun {
  readonly id: string;
  readonly workspaceId: WorkspaceId;
  readonly repository: Repository;
  readonly branch: Branch;
  readonly since: Date;
}

/** A pull request whose hooks are being asked: a push to its branch meanwhile would add files they are not told about. */
export class PullRequestBeingOpened {
  private constructor(
    readonly id: string,
    readonly workspaceId: WorkspaceId,
    readonly repository: Repository,
    readonly branch: Branch,
    readonly since: Date,
  ) {}

  static begun(input: Begun): PullRequestBeingOpened {
    return new PullRequestBeingOpened(
      input.id,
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
