import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { PullRequestOpeningHoldsPort } from '@work/application/ports/pull-request-opening-holds.port';
import { PullRequestOpeningHold } from '@work/domain/value-objects/pull-request-opening-hold.vo';
import { PullRequestTitle } from '@work/domain/value-objects/pull-request-title.vo';
import { pullRequestOpeningHold } from '@work/infrastructure/persistence/drizzle/schemas/pull-request-opening-hold.schema';
import { and, asc, eq, lte } from 'drizzle-orm';

@Injectable()
export class DrizzlePullRequestOpeningHolds implements PullRequestOpeningHoldsPort {
  constructor(private readonly context: DrizzleContext) {}

  async hold(hold: PullRequestOpeningHold): Promise<void> {
    const row = {
      taskId: hold.taskId.value,
      repository: hold.repository.value,
      runId: hold.runId.value,
      stationId: hold.stationId.value,
      title: hold.title.value,
      body: hold.body,
      until: hold.until,
      tries: hold.tries,
    };

    await this.context.db
      .insert(pullRequestOpeningHold)
      .values(row)
      .onConflictDoUpdate({
        target: [
          pullRequestOpeningHold.taskId,
          pullRequestOpeningHold.repository,
        ],
        set: row,
      });
  }

  async due(
    now: Date,
    limit: number,
  ): Promise<readonly PullRequestOpeningHold[]> {
    const rows = await this.context.db
      .select()
      .from(pullRequestOpeningHold)
      .where(lte(pullRequestOpeningHold.until, now))
      .orderBy(asc(pullRequestOpeningHold.until))
      .limit(limit);

    return rows.map((row) =>
      PullRequestOpeningHold.rehydrate({
        taskId: TaskId.of(row.taskId),
        repository: Repository.of(row.repository),
        runId: RunId.of(row.runId),
        stationId: StationId.of(row.stationId),
        title: PullRequestTitle.of(row.title),
        body: row.body,
        until: row.until,
        tries: row.tries,
      }),
    );
  }

  async release(taskId: TaskId, repository: Repository): Promise<void> {
    await this.context.db
      .delete(pullRequestOpeningHold)
      .where(
        and(
          eq(pullRequestOpeningHold.taskId, taskId.value),
          eq(pullRequestOpeningHold.repository, repository.value),
        ),
      );
  }
}
