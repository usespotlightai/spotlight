import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  ChatHoldsPort,
  OpenChatHold,
} from '@work/application/ports/chat-holds.port';
import { taskHold } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';

@Injectable()
export class DrizzleChatHolds implements ChatHoldsPort {
  constructor(private readonly context: DrizzleContext) {}

  async open(
    of: Pick<OpenChatHold, 'workspaceId' | 'userId'> | null,
  ): Promise<readonly OpenChatHold[]> {
    const rows = await this.context.db
      .select({
        workspaceId: taskHold.workspaceId,
        taskId: taskHold.taskId,
        heldBy: taskHold.heldBy,
      })
      .from(taskHold)
      .where(
        and(
          isNull(taskHold.endedAt),
          isNotNull(taskHold.chatId),
          of ? eq(taskHold.workspaceId, of.workspaceId.value) : undefined,
          of ? eq(taskHold.heldBy, of.userId.value) : undefined,
        ),
      )
      .orderBy(asc(taskHold.startedAt), asc(taskHold.id));

    return rows.map((row) => ({
      workspaceId: WorkspaceId.of(row.workspaceId),
      taskId: TaskId.of(row.taskId),
      userId: UserId.of(row.heldBy),
    }));
  }
}
