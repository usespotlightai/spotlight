import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const SUSPENDED_MEMBERS = Symbol('SUSPENDED_MEMBERS');

export interface MemberOfWorkspace {
  readonly workspaceId: WorkspaceId;
  readonly userId: UserId;
}

export interface SuspendedMembersPort {
  // Those who are suspended now. One who left counts as suspended until somebody takes them back.
  suspendedAmong(
    members: readonly MemberOfWorkspace[],
  ): Promise<readonly MemberOfWorkspace[]>;
}
