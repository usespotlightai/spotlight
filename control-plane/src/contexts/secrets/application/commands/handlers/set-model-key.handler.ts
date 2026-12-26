import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { SetModelKeyCommand } from '@secrets/application/commands/set-model-key.command';
import { ModelKeyRefusedError } from '@secrets/application/errors/model-key-refused.error';
import { ModelKeyUncheckedError } from '@secrets/application/errors/model-key-unchecked.error';
import type { ModelKeyChecksPort } from '@secrets/application/ports/model-key-checks.port';
import type { SecretRepository } from '@secrets/domain/repositories/secret.repository';
import { ModelKeySecrets } from '@secrets/domain/services/model-key-secrets';
import { ModelKey } from '@secrets/domain/value-objects/model-key.vo';
import { SecretId } from '@secrets/domain/value-objects/secret-id.vo';
import {
  type Forbidden,
  forbiddenTo,
} from '@shared-kernel/application/dto/resource-outcomes.dto';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';

export type ModelKeySet = { readonly outcome: 'set' } | Forbidden | null;

export class SetModelKeyHandler implements CommandHandlerPort<
  SetModelKeyCommand,
  ModelKeySet
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly secrets: SecretRepository,
    private readonly checks: ModelKeyChecksPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(command: SetModelKeyCommand): Promise<ModelKeySet> {
    try {
      const permissions = await this.access.permissionsInSlug(
        command.slug,
        command.actor.principal,
      );

      if (!permissions) {
        return null;
      }

      if (!permissions.scopes.has('secrets')) {
        return forbiddenTo('secrets');
      }

      const { workspaceId } = permissions;
      const key = ModelKey.of(command.key);
      const secret = ModelKeySecrets.holding(
        await this.secrets.named(workspaceId, key.provider.secretName),
        key,
        {
          newId: () => SecretId.of(this.ids.generate()),
          workspaceId,
          by: ChangeActor.of(command.actor, workspaceId),
          at: this.clock.now(),
        },
      );

      // Outside the transaction, since it asks the provider.
      await this.assertAccepted(key);
      await this.transaction.inTransaction(() => this.secrets.save(secret));

      return { outcome: 'set' };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async assertAccepted(key: ModelKey): Promise<void> {
    const verdict = await this.checks.check(key);

    if (verdict === 'unanswered') {
      throw new ModelKeyUncheckedError(key.provider.name);
    }

    if (verdict !== 'accepted') {
      throw new ModelKeyRefusedError(key.provider.name, verdict);
    }
  }
}
