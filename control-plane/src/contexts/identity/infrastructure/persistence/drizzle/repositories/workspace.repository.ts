import { Workspace } from '@identity/domain/aggregates/workspace.aggregate';
import { WorkspaceInUseError } from '@identity/domain/exceptions/workspace-in-use.error';
import { WorkspaceSlugTakenError } from '@identity/domain/exceptions/workspace-slug-taken.error';
import { WorkspaceVersionConflictError } from '@identity/domain/exceptions/workspace-version-conflict.error';
import type { WorkspaceRepository } from '@identity/domain/repositories/workspace.repository';
import { Dependents } from '@identity/domain/value-objects/dependents.vo';
import { WorkspaceName } from '@identity/domain/value-objects/workspace-name.vo';
import { WorkspaceRole } from '@identity/domain/value-objects/workspace-role.vo';
import { WorkspaceSlug } from '@identity/domain/value-objects/workspace-slug.vo';
import {
  workspace,
  workspaceMember,
} from '@identity/infrastructure/persistence/drizzle/schemas/workspace.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  codeOf,
  RESTRICT_VIOLATION,
  UNIQUE_VIOLATION,
} from '@platform/persistence/drizzle/violations';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { HostAllowList } from '@shared-kernel/domain/value-objects/host-allow-list.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  and,
  eq,
  getTableColumns,
  notInArray,
  type SQL,
  sql,
} from 'drizzle-orm';

const isSlugCollision = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  error.code === UNIQUE_VIOLATION &&
  'constraint' in error &&
  typeof error.constraint === 'string' &&
  error.constraint.includes('slug');

const membersOfWorkspace = sql<
  {
    readonly userId: string;
    readonly role: string;
    readonly suspendedAt: string | null;
  }[]
>`coalesce((select json_agg(json_build_object('userId', ${workspaceMember.userId}, 'role', ${workspaceMember.role}, 'suspendedAt', ${workspaceMember.suspendedAt})) from ${workspaceMember} where ${workspaceMember.workspaceId} = ${workspace.id}), '[]'::json)`;

@Injectable()
export class DrizzleWorkspaceRepository implements WorkspaceRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async isTaken(slug: WorkspaceSlug): Promise<boolean> {
    const found = firstOf(
      await this.context.db
        .select({ id: workspace.id })
        .from(workspace)
        .where(eq(workspace.slug, slug.value))
        .limit(1),
    );

    return found !== undefined;
  }

  async find(workspaceId: WorkspaceId): Promise<Workspace | null> {
    return this.one(eq(workspace.id, workspaceId.value));
  }

  // The lock comes first, in a statement of its own: the one that reads the
  // members after it sees every change that was made while it waited.
  async findForTransaction(
    workspaceId: WorkspaceId,
  ): Promise<Workspace | null> {
    if (!this.context.transacting) {
      throw new Error('A workspace is held only inside a transaction');
    }

    await this.context.db
      .select({ id: workspace.id })
      .from(workspace)
      .where(eq(workspace.id, workspaceId.value))
      .for('no key update');

    return this.find(workspaceId);
  }

  async findBySlug(slug: WorkspaceSlug): Promise<Workspace | null> {
    return this.one(eq(workspace.slug, slug.value));
  }

  private async one(where: SQL): Promise<Workspace | null> {
    const found = firstOf(
      await this.context.db
        .select({ ...getTableColumns(workspace), members: membersOfWorkspace })
        .from(workspace)
        .where(where)
        .limit(1),
    );

    if (!found) {
      return null;
    }

    return Workspace.rehydrate({
      id: WorkspaceId.of(found.id),
      name: WorkspaceName.of(found.name),
      slug: WorkspaceSlug.of(found.slug),
      outboundHosts: HostAllowList.restored(found.outboundHosts),
      members: found.members.map((each) => ({
        userId: UserId.of(each.userId),
        role: WorkspaceRole.of(each.role),
        suspendedAt: nonEmpty(each.suspendedAt)
          ? new Date(each.suspendedAt)
          : null,
      })),
      firstTeamPending: found.firstTeamPending,
      version: found.version,
    });
  }

  async save(saved: Workspace): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.stored(saved);
      await this.events.dispatch(saved.pullEvents());
    });
  }

  private async stored(saved: Workspace): Promise<void> {
    await this.context.inTransaction(async () => {
      if (saved.isDeleted) {
        await this.deleted(saved);
        return;
      }

      const written = await this.context.db
        .update(workspace)
        .set({
          name: saved.name.value,
          slug: saved.slug.value,
          outboundHosts: [...saved.outboundHosts.entries],
          firstTeamPending: saved.firstTeamPending,
          version: saved.version + 1,
        })
        .where(
          and(
            eq(workspace.id, saved.id.value),
            eq(workspace.version, saved.version),
          ),
        )
        .returning({ id: workspace.id });

      if (written.length === 0) {
        throw new WorkspaceVersionConflictError(saved.slug.value);
      }

      await this.writeMembers(saved);
    });
  }

  private async deleted(saved: Workspace): Promise<void> {
    const removed = await this.context.db
      .delete(workspace)
      .where(
        and(
          eq(workspace.id, saved.id.value),
          eq(workspace.version, saved.version),
        ),
      )
      .returning({ id: workspace.id })
      .catch((error: unknown) => {
        throw codeOf(error) === RESTRICT_VIOLATION
          ? new WorkspaceInUseError(saved.slug.value, Dependents.none())
          : error;
      });

    if (removed.length === 0) {
      throw new WorkspaceVersionConflictError(saved.slug.value);
    }
  }

  private async writeMembers(saved: Workspace): Promise<void> {
    const memberIds = saved.members.map((member) => member.userId.value);

    await this.context.db
      .delete(workspaceMember)
      .where(
        and(
          eq(workspaceMember.workspaceId, saved.id.value),
          memberIds.length > 0
            ? notInArray(workspaceMember.userId, memberIds)
            : undefined,
        ),
      );

    for (const member of saved.members) {
      await this.context.db
        .insert(workspaceMember)
        .values({
          workspaceId: saved.id.value,
          userId: member.userId.value,
          role: member.role.value,
          suspendedAt: member.suspendedAt,
        })
        .onConflictDoUpdate({
          target: [workspaceMember.workspaceId, workspaceMember.userId],
          set: { role: member.role.value, suspendedAt: member.suspendedAt },
        });
    }
  }

  async add(added: Workspace): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.inserted(added);
      await this.events.dispatch(added.pullEvents());
    });
  }

  private async inserted(added: Workspace): Promise<void> {
    try {
      await this.context.inTransaction(async () => {
        await this.context.db.insert(workspace).values({
          id: added.id.value,
          name: added.name.value,
          slug: added.slug.value,
          outboundHosts: [...added.outboundHosts.entries],
          firstTeamPending: added.firstTeamPending,
          version: added.version,
        });

        await this.context.db.insert(workspaceMember).values(
          added.members.map((member) => ({
            workspaceId: added.id.value,
            userId: member.userId.value,
            role: member.role.value,
            suspendedAt: member.suspendedAt,
          })),
        );
      });
    } catch (error) {
      if (isSlugCollision(error)) {
        throw new WorkspaceSlugTakenError(added.slug.value);
      }
      throw error;
    }
  }
}
