import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type {
  FollowedTask,
  FollowedTasksReaderPort,
} from '@work/application/ports/followed-tasks-reader.port';
import { task } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';

@Injectable()
export class DrizzleFollowedTasksReader implements FollowedTasksReaderPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async openOf(agent: AgentId): Promise<readonly FollowedTask[]> {
    const rows = await this.db
      .select({
        id: task.id,
        forLine: task.followerForLine,
        asksItsAgent: sql<boolean>`${task.agentAnswersUntil} is not null`,
      })
      .from(task)
      .where(
        and(eq(task.followerAgentId, agent.value), isNull(task.finishedAt)),
      )
      .orderBy(asc(task.createdAt), asc(task.id));

    return rows.map((row) => ({
      id: TaskId.of(row.id),
      forLine: row.forLine,
      asksItsAgent: row.asksItsAgent,
    }));
  }
}
