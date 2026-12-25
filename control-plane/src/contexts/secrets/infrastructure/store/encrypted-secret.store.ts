import type { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { UnreadableSecretError } from '@secrets/application/errors/unreadable-secret.error';
import type {
  SecretStorePort,
  StoredSecret,
} from '@secrets/application/ports/secret-store.port';
import type { Secret } from '@secrets/domain/aggregates/secret.aggregate';
import { SecretValue } from '@secrets/domain/value-objects/secret-value.vo';
import {
  DecryptionFailedError,
  decrypt,
  encrypt,
} from '@secrets/infrastructure/crypto/envelope';
import type { WorkspaceKeys } from '@secrets/infrastructure/crypto/workspace-keys';
import { rehydratedSecret } from '@secrets/infrastructure/persistence/drizzle/mappers/secret.mapper';
import {
  secret as secretTable,
  secretValue,
} from '@secrets/infrastructure/persistence/drizzle/schemas/secret.schema';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq } from 'drizzle-orm';

const aadFor = (secret: Secret): string =>
  ['spotlight:secret:v1', secret.workspaceId.value, secret.name.value].join(
    '\u0000',
  );

export class EncryptedSecretStore implements SecretStorePort {
  constructor(
    private readonly context: DrizzleContext,
    private readonly keys: WorkspaceKeys,
  ) {}

  async store(secret: Secret, value: SecretValue): Promise<void> {
    const key = await this.keys.of(secret.workspaceId);
    const ciphertext = encrypt(
      key,
      Buffer.from(value.revealed(), 'utf8'),
      aadFor(secret),
    );

    await this.context.db
      .insert(secretValue)
      .values({ secretId: secret.id.value, ciphertext })
      .onConflictDoUpdate({
        target: secretValue.secretId,
        set: { ciphertext, storedAt: new Date() },
      });
  }

  async withValue(
    workspaceId: WorkspaceId,
    name: SecretName,
  ): Promise<StoredSecret | null> {
    // One statement reads both, so no change of the secret comes between them.
    const found = firstOf(
      await this.context.db
        .select({
          row: secretTable,
          valueOf: secretValue.secretId,
          ciphertext: secretValue.ciphertext,
        })
        .from(secretTable)
        .leftJoin(secretValue, eq(secretValue.secretId, secretTable.id))
        .where(
          and(
            eq(secretTable.workspaceId, workspaceId.value),
            eq(secretTable.name, name.value),
          ),
        )
        .limit(1),
    );

    if (found === undefined) {
      return null;
    }

    const secret = rehydratedSecret(found);

    return { secret, value: () => this.opened(secret, found.ciphertext) };
  }

  private async opened(
    secret: Secret,
    ciphertext: string | null,
  ): Promise<SecretValue> {
    secret.assertHoldsValue();

    if (ciphertext === null) {
      throw new UnreadableSecretError(
        secret.name.value,
        'No value is stored for it.',
      );
    }

    try {
      const key = await this.keys.of(secret.workspaceId);

      return SecretValue.of(
        decrypt(key, ciphertext, aadFor(secret)).toString('utf8'),
      );
    } catch (error) {
      if (error instanceof DecryptionFailedError) {
        throw new UnreadableSecretError(secret.name.value, error.message);
      }

      throw error;
    }
  }

  async delete(secret: Secret): Promise<void> {
    await this.context.db
      .delete(secretValue)
      .where(eq(secretValue.secretId, secret.id.value));
  }
}
