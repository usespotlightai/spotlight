import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ChatOwnership } from '@work/domain/services/chat-access';

export interface RunsInWorkspace<T> {
  readonly workspaceId: WorkspaceId;
  readonly found: T;
}

export interface RunsOfChat<T> extends ChatOwnership {
  readonly teamId: TeamId;
  readonly found: T;
}
