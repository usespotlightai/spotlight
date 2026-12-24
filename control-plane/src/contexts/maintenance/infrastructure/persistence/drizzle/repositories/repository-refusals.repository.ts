import { RepositoryRefusals } from '@maintenance/domain/aggregates/repository-refusals.aggregate';
import { RepositoryRefusalsVersionConflictError } from '@maintenance/domain/exceptions/repository-refusals-version-conflict.error';
import type { RepositoryRefusalsRepository } from '@maintenance/domain/repositories/repository-refusals.repository';
import { repositoryRefusals } from '@maintenance/infrastructure/persistence/drizzle/schemas/maintenance.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq } from 'drizzle-orm';

type Row = typeof repositoryRefusals.$inferSelect;

const refusalsOf = (row: Row): RepositoryRefusals =>
  RepositoryRefusals.rehydrate({
    teamId: TeamId.of(row.teamId),
    workspaceId: WorkspaceId.of(row.workspaceId),
    repositories: row.repositories.map(Repository.of),
    changedAt: row.changedAt,
    version: row.version,
  });

@Injectable()
export class DrizzleRepositoryRefusalsRepository implements RepositoryRefusalsRepository {
  constructor(private readonly context: DrizzleContext) {}

  async forTeamLocked(input: {
    readonly teamId: TeamId;
    readonly workspaceId: WorkspaceId;
  }): Promise<RepositoryRefusals> {
    const none = RepositoryRefusals.none(input);

    await this.context.db
      .insert(repositoryRefusals)
      .values({
        teamId: none.teamId.value,
        workspaceId: none.workspaceId.value,
        repositories: none.repositories.map((each) => each.value),
        changedAt: none.changedAt,
        version: none.version,
      })
      .onConflictDoNothing();

    const row = firstOf(
      await this.context.db
        .select()
        .from(repositoryRefusals)
        .where(eq(repositoryRefusals.teamId, none.teamId.value))
        .for('update'),
    );

    if (!row) {
      throw new RepositoryRefusalsVersionConflictError();
    }

    return refusalsOf(row);
  }

  async ofTeam(teamId: TeamId): Promise<RepositoryRefusals[]> {
    const rows = await this.context.db
      .select()
      .from(repositoryRefusals)
      .where(eq(repositoryRefusals.teamId, teamId.value));

    return rows.map(refusalsOf);
  }

  async ofWorkspace(workspaceId: WorkspaceId): Promise<RepositoryRefusals[]> {
    const rows = await this.context.db
      .select()
      .from(repositoryRefusals)
      .where(eq(repositoryRefusals.workspaceId, workspaceId.value));

    return rows.map(refusalsOf);
  }

  async save(saved: RepositoryRefusals): Promise<void> {
    const written = await this.context.db
      .update(repositoryRefusals)
      .set({
        repositories: saved.repositories.map((each) => each.value),
        changedAt: saved.changedAt,
        version: saved.version + 1,
      })
      .where(
        and(
          eq(repositoryRefusals.teamId, saved.teamId.value),
          eq(repositoryRefusals.version, saved.version),
        ),
      )
      .returning({ teamId: repositoryRefusals.teamId });

    if (written.length === 0) {
      throw new RepositoryRefusalsVersionConflictError();
    }
  }

  async remove(removed: RepositoryRefusals): Promise<void> {
    const gone = await this.context.db
      .delete(repositoryRefusals)
      .where(
        and(
          eq(repositoryRefusals.teamId, removed.teamId.value),
          eq(repositoryRefusals.version, removed.version),
        ),
      )
      .returning({ teamId: repositoryRefusals.teamId });

    if (gone.length === 0) {
      throw new RepositoryRefusalsVersionConflictError();
    }
  }
}
