import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { FollowedTasksReaderPort } from '@work/application/ports/followed-tasks-reader.port';
import { task } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { and, asc, eq, isNull } from 'drizzle-orm';

@Injectable()
export class DrizzleFollowedTasksReader implements FollowedTasksReaderPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async openOf(agent: AgentId): Promise<readonly TaskId[]> {
    const rows = await this.db
      .select({ id: task.id })
      .from(task)
      .where(
        and(eq(task.followerAgentId, agent.value), isNull(task.finishedAt)),
      )
      .orderBy(asc(task.createdAt), asc(task.id));

    return rows.map((row) => TaskId.of(row.id));
  }
}
