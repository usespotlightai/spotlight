import type {
  InvitePreview,
  InviteReaderPort,
  InviteSummary,
} from '@identity/application/ports/invite-reader.port';
import type { TeamRef } from '@identity/application/read-models/team-ref';
import { WorkspaceInvite } from '@identity/domain/aggregates/workspace-invite.aggregate';
import { Workspace } from '@identity/domain/aggregates/workspace.aggregate';
import {
  type InviteStatus,
  WAITING_INVITE_STATUSES,
} from '@identity/domain/lifecycles/workspace-invite.lifecycle';
import { invitable } from '@identity/domain/value-objects/invite-spec.vo';
import { WorkspaceRole } from '@identity/domain/value-objects/workspace-role.vo';
import { user } from '@identity/infrastructure/persistence/drizzle/schemas/auth.schema';
import {
  team,
  workspace,
  workspaceInvite,
  workspaceInviteTeam,
  workspaceMember,
} from '@identity/infrastructure/persistence/drizzle/schemas/workspace.schema';
import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';

const sender = {
  senderRole: workspaceMember.role,
  senderSuspendedAt: workspaceMember.suspendedAt,
};

const isSender = and(
  eq(workspaceMember.workspaceId, workspaceInvite.workspaceId),
  eq(workspaceMember.userId, workspaceInvite.invitedById),
);

const statusOf = (
  row: {
    readonly acceptedAt: Date | null;
    readonly revokedAt: Date | null;
    readonly expiresAt: Date;
    readonly senderRole: string | null;
    readonly senderSuspendedAt: Date | null;
  },
  now: Date,
): InviteStatus =>
  WorkspaceInvite.statusOf(
    {
      acceptedAt: row.acceptedAt,
      revokedAt: row.revokedAt,
      expiresAt: row.expiresAt,
      senderIsAdmin: Workspace.isAdministrator(
        nonEmpty(row.senderRole)
          ? {
              role: WorkspaceRole.of(row.senderRole),
              suspendedAt: row.senderSuspendedAt,
            }
          : null,
      ),
    },
    now,
  );

@Injectable()
export class DrizzleInviteReader implements InviteReaderPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async waitingInWorkspace(
    workspaceId: WorkspaceId,
    now: Date,
  ): Promise<readonly InviteSummary[]> {
    const rows = await this.db
      .select({
        id: workspaceInvite.id,
        email: workspaceInvite.email,
        role: workspaceInvite.role,
        inviterId: user.id,
        inviterName: user.name,
        inviterImage: user.image,
        invitedAt: workspaceInvite.invitedAt,
        acceptedAt: workspaceInvite.acceptedAt,
        revokedAt: workspaceInvite.revokedAt,
        expiresAt: workspaceInvite.expiresAt,
        ...sender,
      })
      .from(workspaceInvite)
      .leftJoin(user, eq(user.id, workspaceInvite.invitedById))
      .leftJoin(workspaceMember, isSender)
      .where(eq(workspaceInvite.workspaceId, workspaceId.value))
      .orderBy(desc(workspaceInvite.invitedAt));
    const waiting = rows.flatMap((row) => {
      const current = statusOf(row, now);
      const status = WAITING_INVITE_STATUSES.find((each) => each === current);

      return status ? [{ ...row, status }] : [];
    });

    const teams = await this.teamsOf(waiting.map((row) => row.id));

    return waiting.map((row) => ({
      id: row.id,
      email: row.email,
      role: invitable(row.role),
      teams: teams.get(row.id) ?? [],
      invitedBy:
        nonEmpty(row.inviterId) && nonEmpty(row.inviterName)
          ? {
              id: row.inviterId,
              name: row.inviterName,
              image: row.inviterImage,
            }
          : null,
      invitedAt: row.invitedAt,
      expiresAt: row.expiresAt,
      status: row.status,
    }));
  }

  async withToken(hash: TokenHash, now: Date): Promise<InvitePreview | null> {
    const found = firstOf(
      await this.db
        .select({
          id: workspaceInvite.id,
          email: workspaceInvite.email,
          role: workspaceInvite.role,
          workspaceName: workspace.name,
          invitedBy: user.name,
          acceptedAt: workspaceInvite.acceptedAt,
          revokedAt: workspaceInvite.revokedAt,
          expiresAt: workspaceInvite.expiresAt,
          ...sender,
        })
        .from(workspaceInvite)
        .innerJoin(workspace, eq(workspace.id, workspaceInvite.workspaceId))
        .leftJoin(user, eq(user.id, workspaceInvite.invitedById))
        .leftJoin(workspaceMember, isSender)
        .where(eq(workspaceInvite.tokenHash, hash.value))
        .limit(1),
    );

    if (!found) {
      return null;
    }

    const teams = await this.teamsOf([found.id]);

    return {
      email: found.email,
      workspaceName: found.workspaceName,
      invitedBy: found.invitedBy,
      role: invitable(found.role),
      teamNames: (teams.get(found.id) ?? []).map((each) => each.name),
      status: statusOf(found, now),
    };
  }

  private async teamsOf(
    inviteIds: readonly string[],
  ): Promise<ReadonlyMap<string, readonly TeamRef[]>> {
    if (inviteIds.length === 0) {
      return new Map();
    }

    const rows = await this.db
      .select({
        inviteId: workspaceInviteTeam.inviteId,
        id: team.id,
        name: team.name,
      })
      .from(workspaceInviteTeam)
      .innerJoin(team, eq(team.id, workspaceInviteTeam.teamId))
      .where(inArray(workspaceInviteTeam.inviteId, [...inviteIds]))
      .orderBy(asc(team.name));

    const teams = new Map<string, TeamRef[]>();

    for (const row of rows) {
      const inviteTeams = teams.get(row.inviteId) ?? [];

      inviteTeams.push({ id: row.id, name: row.name });
      teams.set(row.inviteId, inviteTeams);
    }

    return teams;
  }
}
