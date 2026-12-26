import type {
  HarnessModelKeyFit,
  ModelKeysPort,
} from '@secrets/application/ports/model-keys.port';
import type { SecretRepository } from '@secrets/domain/repositories/secret.repository';
import { ModelKeySecrets } from '@secrets/domain/services/model-key-secrets';
import type { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class ModelKeys implements ModelKeysPort {
  constructor(private readonly secrets: SecretRepository) {}

  async fitOf(
    workspaceId: WorkspaceId,
    harnessKeys: readonly SecretName[],
  ): Promise<HarnessModelKeyFit> {
    const { fits, providers, otherProvider } = ModelKeySecrets.fitOf(
      await this.secrets.inWorkspace(workspaceId),
      harnessKeys,
    );

    return {
      fits,
      providers: providers.map((each) => each.name),
      otherProvider: otherProvider?.name ?? null,
    };
  }
}
