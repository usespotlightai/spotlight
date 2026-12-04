import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { CreateWorkspaceRunnersCommand } from '@runners/application/commands/runner-resource.commands';
import type { RunnerDefinitionsPort } from '@runners/application/ports/runner-definitions.port';
import { RunnerProblems } from '@runners/application/rendering/runner-problems';
import { WorkspaceRunners } from '@runners/domain/aggregates/workspace-runners.aggregate';
import { InvalidWorkspaceRunnersError } from '@runners/domain/exceptions/invalid-workspace-runners.error';
import { WorkspaceRunnersAlreadyExistError } from '@runners/domain/exceptions/workspace-runners-already-exist.error';
import type { WorkspaceRunnersRepository } from '@runners/domain/repositories/workspace-runners.repository';
import { WorkspaceRunnersId } from '@runners/domain/value-objects/workspace-runners-id.vo';
import {
  forbiddenTo,
  type ResourceCreated,
} from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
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
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class CreateWorkspaceRunnersHandler implements CommandHandlerPort<
  CreateWorkspaceRunnersCommand,
  ResourceCreated | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly definitions: RunnerDefinitionsPort,
    private readonly workspaceRunners: WorkspaceRunnersRepository,
    private readonly creates: IdempotentCreatesPort,
    private readonly ids: IdGeneratorPort,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(
    command: CreateWorkspaceRunnersCommand,
  ): Promise<ResourceCreated | null> {
    try {
      const permissions = await this.access.permissionsIn(
        WorkspaceId.of(command.workspaceId),
        command.actor.principal,
      );

      if (!permissions) {
        return null;
      }

      if (!permissions.scopes.has('runners')) {
        return forbiddenTo('runners');
      }

      const compiled = this.definitions.workspaceRunners(command.definition);

      if (!compiled.ok) {
        return { outcome: 'invalid', problems: compiled.problems };
      }

      const create: IdempotentCreate = {
        by: command.actor.principal.toString(),
        key: IdempotencyKey.of(command.idempotencyKey),
        request: {
          workspaceRunners: 'create',
          workspaceId: command.workspaceId,
          definition: command.definition,
        },
      };

      try {
        return await this.transaction.inTransaction(() =>
          createIdempotently(this.creates, create, async () => {
            const created = WorkspaceRunners.create({
              id: WorkspaceRunnersId.of(this.ids.generate()),
              workspaceId: permissions.workspaceId,
              by: ChangeActor.of(command.actor, permissions.workspaceId),
              trusts: compiled.trusts,
              pools: compiled.pools,
              workingCopies: compiled.workingCopies,
            });

            await this.workspaceRunners.add(created);

            return created.id.value;
          }),
        );
      } catch (error) {
        if (error instanceof WorkspaceRunnersAlreadyExistError) {
          return { outcome: 'already-exists', address: permissions.slug };
        }

        if (error instanceof InvalidWorkspaceRunnersError) {
          return {
            outcome: 'invalid',
            problems: [RunnerProblems.workspaceRunnersInvalid(error)],
          };
        }

        throw error;
      }
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
