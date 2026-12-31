import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { Happened } from '@work/application/contracts/happenings.contract';
import type { CorrelatedTasksPort } from '@work/application/ports/correlated-tasks.port';
import type { OpenTaskOfTeam } from '@work/application/ports/happening-origins.port';
import { correlatedWith } from '@work/infrastructure/persistence/drizzle/readers/correlated-with';
import { isOpenOnALine } from '@work/infrastructure/persistence/drizzle/readers/open-on-a-line';
import { task } from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { workStation } from '@work/infrastructure/persistence/drizzle/schemas/work-station.schema';
import { and, asc, eq, or } from 'drizzle-orm';

@Injectable()
export class DrizzleCorrelatedTasks implements CorrelatedTasksPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async openWith(
    workspaceId: WorkspaceId,
    about: readonly Happened['correlationKeys'][],
  ): Promise<readonly OpenTaskOfTeam[]> {
    const correlated = or(
      ...about.map(({ branch, marks }) =>
        correlatedWith(this.db, workspaceId, branch, marks),
      ),
    );

    if (!correlated) {
      return [];
    }

    const found = await this.db
      .select({ id: task.id, teamId: workStation.teamId })
      .from(task)
      .innerJoin(workStation, eq(workStation.stationId, task.stationId))
      .where(
        and(eq(task.workspaceId, workspaceId.value), isOpenOnALine, correlated),
      )
      .orderBy(asc(task.createdAt), asc(task.id));

    return found.map(({ id, teamId }) => ({
      id: TaskId.of(id),
      teamId: TeamId.of(teamId),
    }));
  }
}
