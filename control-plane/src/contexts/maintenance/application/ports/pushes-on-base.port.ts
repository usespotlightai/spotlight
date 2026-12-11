import type { PushOnBase } from '@maintenance/domain/services/outside-cause';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const PUSHES_ON_BASE = Symbol('MAINTENANCE_PUSHES_ON_BASE');

// What commit order says of these heads, pushed to the branches of the task's pull requests, up to `until`. Null when GitHub's activity does not reach their pushes.
export interface PushesOnBasePort {
  of(
    workspaceId: WorkspaceId,
    pullRequests: readonly string[],
    heads: readonly string[],
    until: Date,
    // When the run that pushed the heads started.
    startedAt: Date | null,
  ): Promise<readonly PushOnBase[] | null>;
}
