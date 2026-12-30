import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  RUN_USAGES,
  type RunUsageFacts,
  type RunUsageReaderPort,
} from '@runs/application/ports/run-usage-reader.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type {
  GoalProgress,
  GoalProgressPort,
  GoalWork,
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
import {
  task,
  taskPullRequest,
} from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { workStation } from '@work/infrastructure/persistence/drizzle/schemas/work-station.schema';
import {
  and,
  asc,
  count,
  eq,
  inArray,
  isNotNull,
  isNull,
  sql,
} from 'drizzle-orm';

const DOLLARS = 'USD';

const dollarsOf = (usage: RunUsageFacts | undefined): number | null =>
  usage?.known === true && usage.totalCost?.currency === DOLLARS
    ? usage.totalCost.amount
    : null;

@Injectable()
export class DrizzleGoalProgress implements GoalProgressPort {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(RUN_USAGES) private readonly usages: RunUsageReaderPort,
  ) {}

  async of(goalId: GoalId): Promise<GoalProgress> {
    const progress = (await this.ofEach([goalId])).get(goalId.value);

    if (!progress) {
      throw new InconsistentStateError('goal', 'has no progress');
    }

    return { ...progress, starting: await this.startingFor(goalId) };
  }

  async ofEach(
    goalIds: readonly GoalId[],
  ): Promise<ReadonlyMap<string, GoalWork>> {
    if (goalIds.length === 0) {
      return new Map();
    }

    const ids = goalIds.map((each) => each.value);
    const [tasks, ended] = await this.context.concurrently(
      () => this.tasksOf(ids),
      () => this.endedRunsOf(ids),
    );
    const usages = await this.usages.forRuns(
      ended.map((each) => RunId.of(each.id)),
    );

    return new Map(
      ids.map((id) => {
        const costs = ended
          .filter((each) => each.goalId === id)
          .map((each) => dollarsOf(usages.get(each.id)));

        return [
          id,
          {
            tasks: tasks.filter((each) => each.goalId === id),
            spentDollars: costs.reduce<number>(
              (sum, each) => sum + (each ?? 0),
              0,
            ),
            unpricedRuns: costs.filter((each) => each === null).length,
          },
        ];
      }),
    );
  }

  private tasksOf(goalIds: string[]) {
    return this.context.db
      .select({
        goalId: task.goalId,
        id: task.id,
        title: task.title,
        lineId: workStation.lineId,
        stationId: task.stationId,
        finishedAt: task.finishedAt,
        createdAt: task.createdAt,
        blockedBy: task.blockedBy,
        completed: sql<boolean>`${workStation.kind} = 'completed'`,
        openPullRequests: sql<string[]>`array(
          SELECT ${taskPullRequest.url} FROM ${taskPullRequest}
          WHERE ${taskPullRequest.taskId} = ${task.id}
            AND ${taskPullRequest.closedAt} IS NULL AND NOT ${taskPullRequest.merged}
          ORDER BY ${taskPullRequest.url}
        )`,
      })
      .from(task)
      .innerJoin(workStation, eq(workStation.stationId, task.stationId))
      .where(inArray(task.goalId, goalIds))
      .orderBy(asc(task.createdAt), asc(task.id));
  }

  private endedRunsOf(goalIds: string[]) {
    return this.context.db
      .select({ goalId: goalTask.goalId, id: dispatch.id })
      .from(goalTask)
      .innerJoin(dispatch, eq(dispatch.taskId, goalTask.taskId))
      .where(
        and(
          inArray(goalTask.goalId, goalIds),
          eq(dispatch.kind, 'task'),
          isNull(dispatch.refused),
          isNotNull(dispatch.endedAt),
        ),
      );
  }

  // A proposal does not say its goal. So each one of the agent that is about to become a task counts.
  private async startingFor(goalId: GoalId): Promise<number> {
    const found = firstOf(
      await this.context.db
        .select({ tasks: count() })
        .from(goal)
        .innerJoin(chat, eq(chat.agentId, goal.agentId))
        .innerJoin(chatMessage, eq(chatMessage.chatId, chat.id))
        .where(
          and(
            eq(goal.id, goalId.value),
            sql`${chatMessage.proposal} ->> 'state' = 'accepted'`,
          ),
        ),
    );

    return found?.tasks ?? 0;
  }
}
