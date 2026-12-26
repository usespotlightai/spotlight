import type { ModelKeysPort } from '@secrets/application/ports/model-keys.port';
import type { SecretRepository } from '@secrets/domain/repositories/secret.repository';
import { ModelKeySecrets } from '@secrets/domain/services/model-key-secrets';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class ModelKeys implements ModelKeysPort {
  constructor(private readonly secrets: SecretRepository) {}

  async usableIn(workspaceId: WorkspaceId): Promise<boolean> {
    return ModelKeySecrets.anyUsable(
      await this.secrets.inWorkspace(workspaceId),
    );
  }
}
