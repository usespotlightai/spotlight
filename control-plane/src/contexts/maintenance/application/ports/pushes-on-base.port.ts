import type { TaskBranch } from '@maintenance/application/ports/work.port';
import type { PushOnBase } from '@maintenance/domain/services/outside-cause';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const PUSHES_ON_BASE = Symbol('MAINTENANCE_PUSHES_ON_BASE');

// When a correction was made: a time GitHub stamped, or how long after its run started by Spotlight's own clock, so the two clocks need not agree.
export type CorrectedAt =
  | { readonly onGitHub: Date }
  | { readonly afterRunStartMs: number | null };

// What commit order says of these heads, pushed to the branches of the task's pull requests, up to the correction. Null when GitHub's activity does not reach their pushes.
export interface PushesOnBasePort {
  of(
    workspaceId: WorkspaceId,
    pullRequests: readonly string[],
    heads: readonly string[],
    correctedAt: CorrectedAt,
  ): Promise<readonly PushOnBase[] | null>;

  // The same of heads pushed to the task's branch before it has a pull request, in each repository Spotlight pushed it to.
  onBranch(
    workspaceId: WorkspaceId,
    branch: TaskBranch,
    heads: readonly string[],
    correctedAt: CorrectedAt,
  ): Promise<readonly PushOnBase[] | null>;
}
