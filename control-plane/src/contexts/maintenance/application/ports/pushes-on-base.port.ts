import type { TaskBranch } from '@maintenance/application/ports/work.port';
import type { PushOnBase } from '@maintenance/domain/services/outside-cause';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const PUSHES_ON_BASE = Symbol('MAINTENANCE_PUSHES_ON_BASE');

// When a correction was made: a time GitHub stamped, or how long after its run started by Spotlight's own clock, so the two clocks need not agree.
export type CorrectedAt =
  | { readonly onGitHub: Date }
  | { readonly afterRunStartMs: number | null };

// What GitHub answered of the heads in one repository: what commit order says of them; unknown when its activity does not reach their pushes; refused when it refuses Spotlight the repository; gone when it no longer has the pull request or commit.
export type RepositoryPushes =
  | {
      readonly kind: 'read';
      readonly repository: Repository;
      readonly pushes: readonly PushOnBase[];
    }
  | {
      readonly kind: 'unknown' | 'refused' | 'gone';
      readonly repository: Repository;
    };

// What commit order says of these heads, pushed to the branches of the task's pull requests, up to the correction. A failure GitHub may recover from is thrown.
export interface PushesOnBasePort {
  of(
    workspaceId: WorkspaceId,
    pullRequests: readonly string[],
    heads: readonly string[],
    correctedAt: CorrectedAt,
  ): Promise<readonly RepositoryPushes[]>;

  // The same of heads pushed to the task's branch before it has a pull request, in each repository Spotlight pushed it to.
  onBranch(
    workspaceId: WorkspaceId,
    branch: TaskBranch,
    heads: readonly string[],
    correctedAt: CorrectedAt,
  ): Promise<readonly RepositoryPushes[]>;
}
