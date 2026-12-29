import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type {
  BoardChanges,
  BoardChangesPort,
} from '@work/application/ports/board-changes.port';
import {
  WORK_CHANGES,
  type WorkChangesPort,
} from '@work/application/ports/work-changes.port';
import { task } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { workStation } from '@work/infrastructure/persistence/drizzle/schemas/work-station.schema';
import { and, arrayOverlaps, eq, inArray, or } from 'drizzle-orm';

@Injectable()
export class DrizzleBoardChanges implements BoardChangesPort {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDatabase,
    @Inject(WORK_CHANGES) private readonly changes: WorkChangesPort,
  ) {}

  async since(
    teamId: TeamId,
    since: readonly number[] | null,
  ): Promise<BoardChanges> {
    const { touched, ...at } = await this.changes.ofTeam(teamId, {
      since,
      person: null,
      queuedToo: false,
    });

    return {
      ...at,
      taskIds:
        touched && !touched.links
          ? (await this.withLinked(teamId, touched.taskIds)).map(TaskId.of)
          : null,
    };
  }

  private async withLinked(
    teamId: TeamId,
    told: readonly string[],
  ): Promise<readonly string[]> {
    if (told.length === 0) {
      return [];
    }

    const linked = await this.db
      .select({
        id: task.id,
        blockedBy: task.blockedBy,
        completedBlockers: task.completedBlockers,
      })
      .from(task)
      .where(
        or(
          inArray(task.id, [...told]),
          and(
            inArray(
              task.stationId,
              this.db
                .select({ id: workStation.stationId })
                .from(workStation)
                .where(eq(workStation.teamId, teamId.value)),
            ),
            or(
              arrayOverlaps(task.blockedBy, [...told]),
              arrayOverlaps(task.completedBlockers, [...told]),
            ),
          ),
        ),
      );
    const named = new Set(told);

    return [
      ...new Set([
        ...told,
        ...linked.flatMap((row) =>
          named.has(row.id)
            ? [...row.blockedBy, ...row.completedBlockers]
            : [row.id],
        ),
      ]),
    ];
  }
}
