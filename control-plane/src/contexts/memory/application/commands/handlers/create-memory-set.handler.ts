import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { CreateMemorySetCommand } from '@memory/application/commands/create-memory-set.command';
import type { MemorySetCompilerPort } from '@memory/application/ports/memory-set-compiler.port';
import { MemorySetProblems } from '@memory/application/rendering/memory-set-problems';
import type { MemorySetResources } from '@memory/application/services/memory-set-resources.service';
import { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import { InvalidMemorySetError } from '@memory/domain/exceptions/invalid-memory-set.error';
import { MemorySetAlreadyExistsError } from '@memory/domain/exceptions/memory-set-already-exists.error';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import {
  forbiddenTo,
  type ResourceCreated,
} from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type {
  IdempotentCreate,
  IdempotentCreatesPort,
} from '@shared-kernel/application/ports/idempotent-creates.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { createIdempotently } from '@shared-kernel/application/services/create-idempotently';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { IdempotencyKey } from '@shared-kernel/domain/value-objects/idempotency-key.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export class CreateMemorySetHandler implements CommandHandlerPort<
  CreateMemorySetCommand,
  ResourceCreated | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly teams: TeamDirectoryPort,
    private readonly compiler: MemorySetCompilerPort,
    private readonly resources: MemorySetResources,
    private readonly sets: MemorySetRepository,
    private readonly creates: IdempotentCreatesPort,
    private readonly ids: IdGeneratorPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(
    command: CreateMemorySetCommand,
  ): Promise<ResourceCreated | null> {
    try {
      const permissions = await this.access.permissionsInWorkspaceOfTeam(
        TeamId.of(command.teamId),
        command.actor.principal,
      );

      if (!permissions) {
        return null;
      }

      if (!permissions.configures) {
        return forbiddenTo('configure');
      }

      const team = await this.teams.find(permissions.teamId);

      if (!team) {
        return null;
      }

      const compiled = this.compiler.compile(command.definition);

      if (!compiled.ok) {
        return { outcome: 'invalid', problems: compiled.problems };
      }

      const [lines, writable] = await Promise.all([
        this.resources.layoutsOf(team.id),
        this.resources.writable(
          team.workspaceId,
          compiled.source,
          compiled.files,
        ),
      ]);
      const create: IdempotentCreate = {
        by: command.actor.principal.toString(),
        key: IdempotencyKey.of(command.idempotencyKey),
        request: {
          memorySet: 'create',
          teamId: command.teamId,
          definition: command.definition,
        },
      };

      try {
        return await this.transaction.inTransaction(() =>
          createIdempotently(this.creates, create, async () => {
            const created = MemorySet.create({
              id: MemorySetId.of(this.ids.generate()),
              workspaceId: team.workspaceId,
              teamId: team.id,
              keys: compiled.keys,
              source: compiled.source,
              files: compiled.files,
              writable,
              lines,
              revisions: () => MemoryRevisionId.of(this.ids.generate()),
              at: this.clock.now(),
              by: ChangeActor.of(command.actor, team.workspaceId),
            });

            await this.sets.save(created);

            return created.id.value;
          }),
        );
      } catch (error) {
        if (error instanceof MemorySetAlreadyExistsError) {
          return {
            outcome: 'already-exists',
            address: [team.key, compiled.keys.line, compiled.keys.station]
              .filter((each) => each !== null)
              .join('/'),
          };
        }

        throw error;
      }
    } catch (error) {
      if (error instanceof InvalidMemorySetError) {
        return {
          outcome: 'invalid',
          problems: [MemorySetProblems.invalid(error)],
        };
      }

      rethrowAsApplicationError(error);
    }
  }
}
