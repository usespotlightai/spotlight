import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { UpdateMemorySetCommand } from '@memory/application/commands/update-memory-set.command';
import type { MemorySetCompilerPort } from '@memory/application/ports/memory-set-compiler.port';
import { MemorySetProblems } from '@memory/application/rendering/memory-set-problems';
import type { MemorySetResources } from '@memory/application/services/memory-set-resources.service';
import { InvalidMemorySetError } from '@memory/domain/exceptions/invalid-memory-set.error';
import { MemorySetVersionConflictError } from '@memory/domain/exceptions/memory-set-version-conflict.error';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import {
  forbiddenTo,
  type ResourceUpdated,
} from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ImmutableFieldError } from '@shared-kernel/domain/exceptions/immutable-field.error';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

export class UpdateMemorySetHandler implements CommandHandlerPort<
  UpdateMemorySetCommand,
  ResourceUpdated | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly compiler: MemorySetCompilerPort,
    private readonly resources: MemorySetResources,
    private readonly sets: MemorySetRepository,
    private readonly ids: IdGeneratorPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(
    command: UpdateMemorySetCommand,
  ): Promise<ResourceUpdated | null> {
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

      const compiled = this.compiler.compile(command.definition);

      if (!compiled.ok) {
        return { outcome: 'invalid', problems: compiled.problems };
      }

      const [lines, writable] = await Promise.all([
        this.resources.layoutsOf(existing.teamId),
        this.resources.writable(
          existing.workspaceId,
          compiled.source,
          compiled.files,
        ),
      ]);

      await this.transaction.inTransaction(() =>
        this.sets.save(
          existing.update({
            keys: compiled.keys,
            source: compiled.source,
            files: compiled.files,
            writable,
            lines,
            revisions: () => MemoryRevisionId.of(this.ids.generate()),
            at: this.clock.now(),
            by: ChangeActor.of(command.actor, permissions.workspaceId),
          }),
        ),
      );

      return { outcome: 'updated', id: id.value };
    } catch (error) {
      if (error instanceof MemorySetVersionConflictError) {
        const current = await this.sets.withId(id);

        return current
          ? { outcome: 'version-conflict', currentVersion: current.version }
          : null;
      }

      if (error instanceof InvalidMemorySetError) {
        return {
          outcome: 'invalid',
          problems: [MemorySetProblems.invalid(error)],
        };
      }

      if (error instanceof ImmutableFieldError) {
        return {
          outcome: 'invalid',
          problems: [MemorySetProblems.immutableField(error)],
        };
      }

      rethrowAsApplicationError(error);
    }
  }
}
