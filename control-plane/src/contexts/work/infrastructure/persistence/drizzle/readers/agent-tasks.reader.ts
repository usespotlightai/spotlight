import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type {
  AgentTasksReaderPort,
  OwnTasks,
} from '@work/application/ports/agent-tasks-reader.port';
import { TaskOrigin } from '@work/domain/value-objects/task-origin.vo';
import {
  chat,
  chatMessage,
} from '@work/infrastructure/persistence/drizzle/schemas/chat.schema';
import {
  task,
  taskNote,
  taskPullRequest,
} from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { and, count, desc, eq, isNull, sql } from 'drizzle-orm';

@Injectable()
export class DrizzleAgentTasksReader implements AgentTasksReaderPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async ownOf(agent: AgentId, latest: number): Promise<OwnTasks> {
    const own = and(
      eq(task.agentOnItsOwn, true),
      sql`starts_with(${task.openedFrom}, ${TaskOrigin.ownedBy(agent)})`,
    );
    const open = await this.db
      .select({ tasks: count() })
      .from(task)
      .where(and(own, isNull(task.finishedAt)));
    const accepted = await this.db
      .select({ tasks: count() })
      .from(chatMessage)
      .innerJoin(chat, eq(chat.id, chatMessage.chatId))
      .where(
        and(
          eq(chat.agentId, agent.value),
          sql`${chatMessage.proposal} ->> 'state' = 'accepted'`,
        ),
      );
    const newest = await this.db
      .select({
        touched: sql<boolean>`(exists (select 1 from ${taskNote} where ${taskNote.taskId} = ${task.id} and ${taskNote.voice} = 'person') or exists (select 1 from ${taskPullRequest} where ${taskPullRequest.taskId} = ${task.id} and ${taskPullRequest.merged}))`,
      })
      .from(task)
      .where(own)
      .orderBy(desc(task.createdAt), desc(task.id))
      .limit(latest);
    const touched = newest.findIndex((each) => each.touched);

    return {
      open: (firstOf(open)?.tasks ?? 0) + (firstOf(accepted)?.tasks ?? 0),
      untouchedInARow: touched === -1 ? newest.length : touched,
    };
  }
}
