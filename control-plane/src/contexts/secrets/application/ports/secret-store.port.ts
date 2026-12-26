import type { Secret } from '@secrets/domain/aggregates/secret.aggregate';
import type { SecretValue } from '@secrets/domain/value-objects/secret-value.vo';
import type { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const SECRET_STORE = Symbol('SECRET_STORE');

export interface StoredSecret {
  readonly secret: Secret;

  // The value the secret had when it was read, so its hosts and its sandbox rule are the ones of this value.
  value(): Promise<SecretValue>;
}

export interface SecretStorePort {
  withValue(
    workspaceId: WorkspaceId,
    name: SecretName,
  ): Promise<StoredSecret | null>;
}
