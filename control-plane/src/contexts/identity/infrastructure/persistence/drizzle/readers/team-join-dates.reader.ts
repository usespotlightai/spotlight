import type {
  TeamJoinDates,
  TeamJoinDatesPort,
} from '@identity/application/ports/team-join-dates.port';
import { teamMember } from '@identity/infrastructure/persistence/drizzle/schemas/workspace.schema';
import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { eq } from 'drizzle-orm';

@Injectable()
export class DrizzleTeamJoinDatesReader implements TeamJoinDatesPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async in(workspaceId: WorkspaceId): Promise<TeamJoinDates> {
    const rows = await this.db
      .select({
        teamId: teamMember.teamId,
        userId: teamMember.userId,
        at: teamMember.createdAt,
      })
      .from(teamMember)
      .where(eq(teamMember.workspaceId, workspaceId.value));
    const byTeam = new Map<string, Map<string, Date>>();

    for (const { teamId, userId, at } of rows) {
      const members = byTeam.get(teamId) ?? new Map<string, Date>();
      byTeam.set(teamId, members.set(userId, at));
    }

    return byTeam;
  }
}
