import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  RUN_USAGES,
  type RunUsageReaderPort,
} from '@runs/application/ports/run-usage-reader.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type {
  GoalProgress,
  GoalProgressPort,
} from '@work/application/ports/goal-progress.port';
import type { GoalId } from '@work/domain/value-objects/goal-id.vo';
import {
  chat,
  chatMessage,
} from '@work/infrastructure/persistence/drizzle/schemas/chat.schema';
import { dispatch } from '@work/infrastructure/persistence/drizzle/schemas/dispatch.schema';
import {
  goal,
  goalTask,
} from '@work/infrastructure/persistence/drizzle/schemas/goal.schema';
import { task } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { workStation } from '@work/infrastructure/persistence/drizzle/schemas/work-station.schema';
import { and, asc, count, eq, isNotNull, isNull, sql } from 'drizzle-orm';

const DOLLARS = 'USD';

@Injectable()
export class DrizzleGoalProgress implements GoalProgressPort {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(RUN_USAGES) private readonly usages: RunUsageReaderPort,
  ) {}

  async of(goalId: GoalId): Promise<GoalProgress> {
    const tasks = await this.context.db
      .select({
        id: task.id,
        title: task.title,
        lineId: workStation.lineId,
        stationId: task.stationId,
        finishedAt: task.finishedAt,
        createdAt: task.createdAt,
        blockedBy: task.blockedBy,
      })
      .from(task)
      .innerJoin(workStation, eq(workStation.stationId, task.stationId))
      .where(eq(task.goalId, goalId.value))
      .orderBy(asc(task.createdAt), asc(task.id));
    const ended = await this.context.db
      .select({ id: dispatch.id })
      .from(goalTask)
      .innerJoin(dispatch, eq(dispatch.taskId, goalTask.taskId))
      .where(
        and(
          eq(goalTask.goalId, goalId.value),
          eq(dispatch.kind, 'task'),
          isNull(dispatch.refused),
          isNotNull(dispatch.endedAt),
        ),
      );
    const starting = await this.context.db
      .select({ tasks: count() })
      .from(goal)
      .innerJoin(chat, eq(chat.agentId, goal.agentId))
      .innerJoin(chatMessage, eq(chatMessage.chatId, chat.id))
      .where(
        and(
          eq(goal.id, goalId.value),
          sql`${chatMessage.proposal} ->> 'state' = 'accepted'`,
        ),
      );
    const usages = await this.usages.forRuns(
      ended.map((each) => RunId.of(each.id)),
    );
    const costs = ended.map((each) => {
      const usage = usages.get(each.id);

      return usage?.known === true && usage.totalCost?.currency === DOLLARS
        ? usage.totalCost.amount
        : null;
    });

    return {
      tasks,
      spentDollars: costs.reduce<number>((sum, each) => sum + (each ?? 0), 0),
      unpricedRuns: costs.filter((each) => each === null).length,
      starting: firstOf(starting)?.tasks ?? 0,
    };
  }
}
