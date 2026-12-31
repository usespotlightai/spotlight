import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { ProposedTasksPort } from '@work/application/ports/proposed-tasks.port';
import type { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import { task } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { and, eq } from 'drizzle-orm';

@Injectable()
export class DrizzleProposedTasks implements ProposedTasksPort {
  constructor(private readonly context: DrizzleContext) {}

  async hasTaskFrom(origin: ProposalOrigin): Promise<boolean> {
    const found = await this.context.db
      .select({ id: task.id })
      .from(task)
      .where(
        origin.kind === 'chat'
          ? and(
              eq(task.proposedInChatId, origin.chatId.value),
              eq(task.proposedInPosition, origin.position.value),
            )
          : and(
              eq(task.proposedByTaskId, origin.taskId.value),
              eq(task.proposedByNumber, origin.number),
            ),
      )
      .limit(1);

    return found.length > 0;
  }
}
