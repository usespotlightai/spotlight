import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { DeleteMemorySetCommand } from '@memory/application/commands/delete-memory-set.command';
import { MemorySetVersionConflictError } from '@memory/domain/exceptions/memory-set-version-conflict.error';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import {
  forbiddenTo,
  type ResourceDeleted,
} from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

export class DeleteMemorySetHandler implements CommandHandlerPort<
  DeleteMemorySetCommand,
  ResourceDeleted | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly sets: MemorySetRepository,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(
    command: DeleteMemorySetCommand,
  ): Promise<ResourceDeleted | null> {
    const id = MemorySetId.of(command.setId);

    try {
      const existing = await this.sets.withId(id);
      const permissions = existing
        ? await this.access.permissionsInWorkspaceOfTeam(
            existing.teamId,
            command.actor.principal,
          )
        : null;

      if (!existing || !permissions) {
        return null;
      }

      if (!permissions.configures) {
        return forbiddenTo('configure');
      }

      existing.assertVersion(command.expectedVersion);

      await this.transaction.inTransaction(() =>
        this.sets.save(
          existing.delete(
            this.clock.now(),
            ChangeActor.of(command.actor, permissions.workspaceId),
          ),
        ),
      );

      return { outcome: 'deleted' };
    } catch (error) {
      if (error instanceof MemorySetVersionConflictError) {
        const current = await this.sets.withId(id);

        return current
          ? { outcome: 'version-conflict', currentVersion: current.version }
          : null;
      }

      rethrowAsApplicationError(error);
    }
  }
}
