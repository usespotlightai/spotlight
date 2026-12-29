import type {
  MemberOfWorkspace,
  SuspendedMembersPort,
} from '@identity/application/ports/suspended-members.port';
import { workspaceMember } from '@identity/infrastructure/persistence/drizzle/schemas/workspace.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { and, inArray, isNotNull } from 'drizzle-orm';

const unique = (values: readonly string[]): string[] => [...new Set(values)];

@Injectable()
export class DrizzleSuspendedMembers implements SuspendedMembersPort {
  constructor(private readonly context: DrizzleContext) {}

  async suspendedAmong(
    members: readonly MemberOfWorkspace[],
  ): Promise<readonly MemberOfWorkspace[]> {
    if (members.length === 0) {
      return [];
    }

    const rows = await this.context.db
      .select({
        workspaceId: workspaceMember.workspaceId,
        userId: workspaceMember.userId,
      })
      .from(workspaceMember)
      .where(
        and(
          inArray(
            workspaceMember.workspaceId,
            unique(members.map((each) => each.workspaceId.value)),
          ),
          inArray(
            workspaceMember.userId,
            unique(members.map((each) => each.userId.value)),
          ),
          isNotNull(workspaceMember.suspendedAt),
        ),
      );

    return members.filter((each) =>
      rows.some(
        (row) =>
          row.workspaceId === each.workspaceId.value &&
          row.userId === each.userId.value,
      ),
    );
  }
}
