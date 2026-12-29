import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { UpdateHookCommand } from '@integrations/application/commands/update-hook.command';
import type { HookCompilerPort } from '@integrations/application/ports/hook-compiler.port';
import { HookProblems } from '@integrations/application/rendering/hook-problems';
import type { EnabledTools } from '@integrations/application/services/enabled-tools.service';
import type { HookAllowancesService } from '@integrations/application/services/hook-allowances.service';
import { hookToSave } from '@integrations/application/services/hooks-to-save';
import { signingSecretChange } from '@integrations/application/services/signing-secrets';
import { HookDefinitionVersionConflictError } from '@integrations/domain/exceptions/hook-definition-version-conflict.error';
import { InvalidHookError } from '@integrations/domain/exceptions/invalid-hook.error';
import type { HookDefinitionRepository } from '@integrations/domain/repositories/hook-definition.repository';
import { HookDefinitionId } from '@integrations/domain/value-objects/hook-definition-id.vo';
import type { CredentialEncryptionPort } from '@secrets/application/ports/credential-encryption.port';
import {
  forbiddenTo,
  type ResourceUpdated,
} from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ImmutableFieldError } from '@shared-kernel/domain/exceptions/immutable-field.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

export class UpdateHookHandler implements CommandHandlerPort<
  UpdateHookCommand,
  ResourceUpdated | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly compiler: HookCompilerPort,
    private readonly allowances: HookAllowancesService,
    private readonly enabledTools: EnabledTools,
    private readonly encryption: CredentialEncryptionPort,
    private readonly definitions: HookDefinitionRepository,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(command: UpdateHookCommand): Promise<ResourceUpdated | null> {
    const id = HookDefinitionId.of(command.hookId);

    try {
      const existing = await this.definitions.withId(id);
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

      const compiled = hookToSave(this.compiler, command.definition);

      if (!compiled.ok) {
        return { outcome: 'invalid', problems: compiled.problems };
      }

      const hosts = await this.allowances.hostsOf(existing.workspaceId);

      if (nonEmpty(compiled.secret?.secret)) {
        await this.encryption.ready(existing.workspaceId.value);
      }

      await this.transaction.inTransaction(async () => {
        await this.enabledTools.lock(existing.teamId);

        await this.definitions.save(
          existing.update(
            compiled,
            signingSecretChange(compiled.secret),
            await this.allowances.onTeam(existing.teamId, hosts),
            ChangeActor.of(command.actor, permissions.workspaceId),
          ),
        );
      });

      return { outcome: 'updated', id: id.value };
    } catch (error) {
      if (error instanceof HookDefinitionVersionConflictError) {
        const current = await this.definitions.withId(id);

        return current
          ? { outcome: 'version-conflict', currentVersion: current.version }
          : null;
      }

      if (error instanceof ImmutableFieldError) {
        const current = await this.definitions.withId(id);

        return {
          outcome: 'invalid',
          problems: [
            HookProblems.immutableField(current?.key.value ?? '', error),
          ],
        };
      }

      if (error instanceof InvalidHookError) {
        const current = await this.definitions.withId(id);

        return {
          outcome: 'invalid',
          problems: [HookProblems.invalid(current?.key.value ?? '', error)],
        };
      }

      rethrowAsApplicationError(error);
    }
  }
}
