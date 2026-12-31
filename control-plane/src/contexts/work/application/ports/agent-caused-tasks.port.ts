import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { TaskMark } from '@work/application/contracts/happenings.contract';

export interface AgentCausedTasksPort {
  // Whether a task that an agent follows for more than its line, or that came out of a chat with one, has the branch or one of the marks.
  anyWith(
    workspaceId: WorkspaceId,
    branch: string | null,
    marks: readonly TaskMark[],
  ): Promise<boolean>;
}
