import type {
  TeamJoinDates,
  TeamJoinDatesPort,
} from '@identity/application/ports/team-join-dates.port';
import { teamMember } from '@identity/infrastructure/persistence/drizzle/schemas/workspace.schema';
import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq } from 'drizzle-orm';

@Injectable()
export class DrizzleTeamJoinDatesReader implements TeamJoinDatesPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async of(workspaceId: WorkspaceId, person: UserId): Promise<TeamJoinDates> {
    const rows = await this.db
      .select({ teamId: teamMember.teamId, at: teamMember.createdAt })
      .from(teamMember)
      .where(
        and(
          eq(teamMember.userId, person.value),
          eq(teamMember.workspaceId, workspaceId.value),
        ),
      );

    return new Map(rows.map(({ teamId, at }) => [teamId, at]));
  }

  async ofAll(
    workspaceId: WorkspaceId,
  ): Promise<ReadonlyMap<string, TeamJoinDates>> {
    const rows = await this.db
      .select({
        teamId: teamMember.teamId,
        userId: teamMember.userId,
        at: teamMember.createdAt,
      })
      .from(teamMember)
      .where(eq(teamMember.workspaceId, workspaceId.value));
    const byPerson = new Map<string, Map<string, Date>>();

    for (const { teamId, userId, at } of rows) {
      const teams = byPerson.get(userId) ?? new Map<string, Date>();
      byPerson.set(userId, teams.set(teamId, at));
    }

    return byPerson;
  }
}
