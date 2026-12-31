import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { TaskMark } from '@work/application/contracts/happenings.contract';
import type { AgentCausedTasksPort } from '@work/application/ports/agent-caused-tasks.port';
import { TaskOrigin } from '@work/domain/value-objects/task-origin.vo';
import { chat } from '@work/infrastructure/persistence/drizzle/schemas/chat.schema';
import {
  task,
  taskMark,
} from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { and, eq, inArray, isNotNull, isNull, not, or, sql } from 'drizzle-orm';

@Injectable()
export class DrizzleAgentCausedTasks implements AgentCausedTasksPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async anyWith(
    workspaceId: WorkspaceId,
    branch: string | null,
    marks: readonly TaskMark[],
  ): Promise<boolean> {
    const named = nonEmpty(branch) ? eq(task.branch, branch) : undefined;
    const marked =
      marks.length > 0
        ? inArray(
            task.id,
            this.db
              .select({ id: taskMark.taskId })
              .from(taskMark)
              .where(
                and(
                  eq(taskMark.workspaceId, workspaceId.value),
                  or(
                    ...marks.map((mark) =>
                      and(
                        eq(taskMark.kind, mark.kind),
                        eq(taskMark.value, mark.value),
                      ),
                    ),
                  ),
                ),
              ),
          )
        : undefined;

    if (!named && !marked) {
      return false;
    }

    const found = await this.db
      .select({ id: task.id })
      .from(task)
      .leftJoin(chat, eq(chat.id, task.proposedInChatId))
      .where(
        and(
          eq(task.workspaceId, workspaceId.value),
          or(
            and(isNotNull(task.followerAgentId), not(task.followerForLine)),
            isNotNull(chat.agentId),
            // These still hold once the agent is deleted: its chats go with it, and its tasks go to another agent or to people.
            and(isNotNull(task.proposedInChatId), isNull(chat.id)),
            ...TaskOrigin.ofAgents.map(
              (each) => sql`starts_with(${task.openedFrom}, ${each})`,
            ),
          ),
          or(named, marked),
        ),
      )
      .limit(1);

    return found.length > 0;
  }
}
