import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { TaskMark } from '@work/application/contracts/happenings.contract';

export interface AgentTasksPort {
  // Whether a task that came out of a chat with a named agent has the branch or one of the marks.
  anyWith(
    workspaceId: WorkspaceId,
    branch: string | null,
    marks: readonly TaskMark[],
  ): Promise<boolean>;
}
