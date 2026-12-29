import { Secret } from '@secrets/domain/aggregates/secret.aggregate';
import { SecretBindings } from '@secrets/domain/value-objects/secret-bindings.vo';
import { SecretId } from '@secrets/domain/value-objects/secret-id.vo';
import { ValueVersion } from '@secrets/domain/value-objects/value-version.vo';
import type { secret } from '@secrets/infrastructure/persistence/drizzle/schemas/secret.schema';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

type SecretRow = typeof secret.$inferSelect;

interface Held {
  readonly row: SecretRow;
  readonly valueOf: string | null;
}

export const rehydratedSecret = ({ row, valueOf }: Held): Secret =>
  Secret.rehydrate({
    id: SecretId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    name: SecretName.of(row.name),
    bindings: SecretBindings.of(row.bindings),
    sandbox: row.sandbox,
    valueVersion:
      row.valueVersion === null ? null : ValueVersion.of(row.valueVersion),
    holdsValue: valueOf !== null,
    rotatedAt: row.rotatedAt,
    version: row.version,
  });
