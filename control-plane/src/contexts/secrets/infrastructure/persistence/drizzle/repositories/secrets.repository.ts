import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  codeOf,
  UNIQUE_VIOLATION,
} from '@platform/persistence/drizzle/violations';
import type { Secret } from '@secrets/domain/aggregates/secret.aggregate';
import { SecretAlreadyExistsError } from '@secrets/domain/exceptions/secret-already-exists.error';
import { SecretVersionConflictError } from '@secrets/domain/exceptions/secret-version-conflict.error';
import type { SecretRepository } from '@secrets/domain/repositories/secret.repository';
import type { SecretId } from '@secrets/domain/value-objects/secret-id.vo';
import { rehydratedSecret } from '@secrets/infrastructure/persistence/drizzle/mappers/secret.mapper';
import {
  secret,
  secretValue,
} from '@secrets/infrastructure/persistence/drizzle/schemas/secret.schema';
import type { EncryptedSecretStore } from '@secrets/infrastructure/store/encrypted-secret.store';
import type { DomainEventDispatcher } from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq, type SQL } from 'drizzle-orm';

const collided = (error: unknown): boolean =>
  codeOf(error) === UNIQUE_VIOLATION;

const inPlace = (record: Secret) =>
  and(eq(secret.id, record.id.value), eq(secret.version, record.version));

export class DrizzleSecrets implements SecretRepository {
  constructor(
    private readonly context: DrizzleContext,
    private readonly events: DomainEventDispatcher,
    private readonly values: EncryptedSecretStore,
  ) {}

  withId(id: SecretId): Promise<Secret | null> {
    return this.first(eq(secret.id, id.value));
  }

  named(workspaceId: WorkspaceId, name: SecretName): Promise<Secret | null> {
    return this.first(
      and(
        eq(secret.workspaceId, workspaceId.value),
        eq(secret.name, name.value),
      ),
    );
  }

  async inWorkspace(workspaceId: WorkspaceId): Promise<readonly Secret[]> {
    return (await this.held(eq(secret.workspaceId, workspaceId.value))).map(
      rehydratedSecret,
    );
  }

  async save(record: Secret): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.stored(record);
      await this.applyValueWrite(record);

      await this.events.dispatch(record.pullEvents());
    });
  }

  private async stored(record: Secret): Promise<void> {
    const fields = {
      bindings: record.bindings.all.map((each) => ({
        host: each.host.value,
        location: each.target.location,
        name: each.target.name,
        prefix: each.prefix,
      })),
      sandbox: record.sandbox,
      valueVersion: record.valueVersion?.value ?? null,
      rotatedAt: record.rotatedAt,
    };

    if (record.isNew) {
      try {
        await this.context.db.insert(secret).values({
          id: record.id.value,
          workspaceId: record.workspaceId.value,
          name: record.name.value,
          version: record.version,
          ...fields,
        });
      } catch (error) {
        if (collided(error)) {
          throw new SecretAlreadyExistsError(record.name.value);
        }

        throw error;
      }

      return;
    }

    const touched = record.isDeleted
      ? await this.context.db
          .delete(secret)
          .where(inPlace(record))
          .returning({ id: secret.id })
      : await this.context.db
          .update(secret)
          .set({ ...fields, version: record.version + 1 })
          .where(inPlace(record))
          .returning({ id: secret.id });

    if (touched.length === 0) {
      throw new SecretVersionConflictError(record.name.value);
    }
  }

  private async applyValueWrite(record: Secret): Promise<void> {
    await record.valueWrite({
      store: (value) => this.values.store(record, value),
      delete: () => this.values.delete(record),
      keep: async () => {},
    });
  }

  private async first(where: SQL | undefined): Promise<Secret | null> {
    const found = firstOf(await this.held(where).limit(1));

    return found !== undefined ? rehydratedSecret(found) : null;
  }

  private held(where: SQL | undefined) {
    return this.context.db
      .select({ row: secret, valueOf: secretValue.secretId })
      .from(secret)
      .leftJoin(secretValue, eq(secretValue.secretId, secret.id))
      .where(where);
  }
}
