import { Injectable } from '@nestjs/common';
import { appNow } from '@platform/persistence/drizzle/columns';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type {
  StoredDraft,
  TaskDraftStatesPort,
} from '@work/application/ports/task-draft-states.port';
import { taskDraftState } from '@work/infrastructure/persistence/drizzle/schemas/task-draft.schema';
import { task } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { eq } from 'drizzle-orm';

@Injectable()
export class DrizzleTaskDraftStates implements TaskDraftStatesPort {
  constructor(private readonly context: DrizzleContext) {}

  async read(taskId: TaskId): Promise<StoredDraft> {
    const [keptRows, sentRows] = await Promise.all([
      this.context.db
        .select({ state: taskDraftState.state })
        .from(taskDraftState)
        .where(eq(taskDraftState.taskId, taskId.value))
        .limit(1),
      this.context.db
        .select({ generation: task.draftGeneration })
        .from(task)
        .where(eq(task.id, taskId.value))
        .limit(1),
    ]);

    return {
      state: firstOf(keptRows)?.state ?? null,
      generation: firstOf(sentRows)?.generation ?? 0,
    };
  }

  async keep(taskId: TaskId, state: Uint8Array): Promise<void> {
    await this.context.db
      .insert(taskDraftState)
      .values({ taskId: taskId.value, state, updatedAt: appNow() })
      .onConflictDoUpdate({
        target: taskDraftState.taskId,
        set: { state, updatedAt: appNow() },
      });
  }

  async forget(taskId: TaskId): Promise<void> {
    await this.context.db
      .delete(taskDraftState)
      .where(eq(taskDraftState.taskId, taskId.value));
  }
}
