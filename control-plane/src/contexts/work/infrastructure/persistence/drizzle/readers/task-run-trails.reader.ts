import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import type {
  RecordedAttempt,
  RunTrailRead,
} from '@runs/application/contracts/run-journal.contract';
import {
  RUN_JOURNALS,
  type RunJournalsPort,
} from '@runs/application/ports/run-journals.port';
import {
  RUN_USAGES,
  type RunUsageFacts,
  type RunUsageReaderPort,
} from '@runs/application/ports/run-usage-reader.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  RecordedTaskAttempt,
  RunMeasures,
  TaskAttemptsPage,
  TaskRunTrailsPort,
} from '@work/application/ports/task-run-trails.port';
import { dispatch } from '@work/infrastructure/persistence/drizzle/schemas/dispatch.schema';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';

const measuresOf = (usage: RunUsageFacts): RunMeasures =>
  usage.known
    ? {
        contextTokens: usage.contextTokens,
        contextWindow: usage.contextWindow,
        contextOverflowed: usage.contextOverflowed,
        cost: usage.totalCost && { ...usage.totalCost },
      }
    : {
        contextTokens: null,
        contextWindow: null,
        contextOverflowed: false,
        cost: null,
      };

const TASK_RUN = and(
  eq(dispatch.kind, 'task'),
  isNull(dispatch.refused),
  isNotNull(dispatch.teamId),
  isNotNull(dispatch.taskId),
);

@Injectable()
export class DrizzleTaskRunTrails implements TaskRunTrailsPort {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDatabase,
    @Inject(RUN_JOURNALS) private readonly journals: RunJournalsPort,
    @Inject(RUN_USAGES) private readonly usages: RunUsageReaderPort,
  ) {}

  async recordedAttemptOf(
    runId: RunId,
    attempt: number,
  ): Promise<RecordedTaskAttempt | null> {
    const found = firstOf(
      await this.db
        .select({
          workspaceId: dispatch.workspaceId,
          teamId: dispatch.teamId,
          taskId: dispatch.taskId,
        })
        .from(dispatch)
        .where(and(eq(dispatch.id, runId.value), TASK_RUN))
        .limit(1),
    );
    const recorded = (await this.journals.recordedAttemptsOf([runId])).find(
      (each) => each.attempt === attempt,
    );

    if (!found || found.teamId === null || found.taskId === null || !recorded) {
      return null;
    }

    return {
      runId,
      attempt,
      workspaceId: WorkspaceId.of(found.workspaceId),
      teamId: TeamId.of(found.teamId),
      taskId: TaskId.of(found.taskId),
      recordedAt: recorded.recordedAt,
    };
  }

  trailOf(runId: RunId, attempt: number): Promise<RunTrailRead> {
    return this.journals.trailOf(runId, attempt);
  }

  recordedAttemptsOf(runIds: readonly RunId[]): Promise<RecordedAttempt[]> {
    return this.journals.recordedAttemptsOf(runIds);
  }

  async measuresOf(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, RunMeasures>> {
    const usages = await this.usages.forRuns(runIds);

    return new Map(
      [...usages.entries()].map(([runId, usage]) => [runId, measuresOf(usage)]),
    );
  }

  async recordedTaskAttemptsSince(
    since: Date,
    after: string | null,
    max: number,
  ): Promise<TaskAttemptsPage> {
    const page = await this.journals.recordedAttemptsSince(since, after, max);
    const runIds = [...new Set(page.attempts.map((each) => each.runId))];
    const tasks = new Map(
      (runIds.length === 0
        ? []
        : await this.db
            .select({
              id: dispatch.id,
              workspaceId: dispatch.workspaceId,
              teamId: dispatch.teamId,
              taskId: dispatch.taskId,
            })
            .from(dispatch)
            .where(and(inArray(dispatch.id, runIds), TASK_RUN))
      ).map((each) => [each.id, each] as const),
    );

    return {
      read: page.attempts.length,
      attempts: page.attempts.flatMap((each): RecordedTaskAttempt[] => {
        const task = tasks.get(each.runId);

        return task === undefined ||
          task.teamId === null ||
          task.taskId === null
          ? []
          : [
              {
                runId: RunId.of(each.runId),
                attempt: each.attempt,
                workspaceId: WorkspaceId.of(task.workspaceId),
                teamId: TeamId.of(task.teamId),
                taskId: TaskId.of(task.taskId),
                recordedAt: each.recordedAt,
              },
            ];
      }),
      next: page.next,
    };
  }
}
