import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const CHAT_HOLDS = Symbol('CHAT_HOLDS');

export interface OpenChatHold {
  readonly workspaceId: WorkspaceId;
  readonly taskId: TaskId;
  readonly userId: UserId;
}

export interface ChatHoldsPort {
  // Without a person, those of everybody in every workspace.
  open(
    of: Pick<OpenChatHold, 'workspaceId' | 'userId'> | null,
  ): Promise<readonly OpenChatHold[]>;
}
