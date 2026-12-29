import type {
  MemberReaderPort,
  TeamMemberSummary,
  WorkspaceMemberSummary,
} from '@identity/application/ports/member-reader.port';
import type { TeamRef } from '@identity/application/read-models/team-ref';
import { user } from '@identity/infrastructure/persistence/drizzle/schemas/auth.schema';
import {
  team,
  teamMember,
  workspaceMember,
} from '@identity/infrastructure/persistence/drizzle/schemas/workspace.schema';
import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, eq } from 'drizzle-orm';

@Injectable()
export class DrizzleMemberReader implements MemberReaderPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async listForTeam(
    teamId: TeamId,
    workspaceId: WorkspaceId,
  ): Promise<readonly TeamMemberSummary[]> {
    return this.db
      .select({
        id: user.id,
        name: user.name,
        image: user.image,
        role: workspaceMember.role,
        suspendedAt: workspaceMember.suspendedAt,
      })
      .from(teamMember)
      .innerJoin(user, eq(user.id, teamMember.userId))
      .innerJoin(
        workspaceMember,
        and(
          eq(workspaceMember.workspaceId, workspaceId.value),
          eq(workspaceMember.userId, teamMember.userId),
        ),
      )
      .where(eq(teamMember.teamId, teamId.value))
      .orderBy(asc(user.name));
  }

  async listForWorkspace(
    workspaceId: WorkspaceId,
  ): Promise<readonly WorkspaceMemberSummary[]> {
    const rows = await this.db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        image: user.image,
        role: workspaceMember.role,
        joinedAt: workspaceMember.createdAt,
        suspendedAt: workspaceMember.suspendedAt,
      })
      .from(workspaceMember)
      .innerJoin(user, eq(user.id, workspaceMember.userId))
      .where(eq(workspaceMember.workspaceId, workspaceId.value))
      .orderBy(asc(user.name));

    const onTeams = await this.db
      .select({ userId: teamMember.userId, id: team.id, name: team.name })
      .from(teamMember)
      .innerJoin(team, eq(team.id, teamMember.teamId))
      .where(eq(team.workspaceId, workspaceId.value))
      .orderBy(asc(team.name));

    const teamsOf = new Map<string, TeamRef[]>();

    for (const each of onTeams) {
      const memberTeams = teamsOf.get(each.userId) ?? [];

      memberTeams.push({ id: each.id, name: each.name });
      teamsOf.set(each.userId, memberTeams);
    }

    return rows.map((row) => ({ ...row, teams: teamsOf.get(row.id) ?? [] }));
  }
}
