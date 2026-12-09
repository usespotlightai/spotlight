import { appNow, timestamptz } from '@platform/persistence/drizzle/columns';
import {
  DEFAULT_SECRET_SANDBOX,
  type SecretSandbox,
} from '@secrets/domain/value-objects/secret-sandbox.vo';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  unique,
} from 'drizzle-orm/pg-core';

export interface SecretBindingRow {
  readonly host: string;
  readonly location: string;
  readonly name: string;
  readonly prefix: string;
}

export const secret = pgTable(
  'secret',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    name: text('name').notNull(),
    bindings: jsonb('bindings').$type<SecretBindingRow[]>().notNull(),
    sandbox: text('sandbox')
      .$type<SecretSandbox>()
      .notNull()
      .default(DEFAULT_SECRET_SANDBOX),
    valueVersion: integer('value_version'),
    rotatedAt: timestamptz('rotated_at').notNull(),
    version: integer('version').notNull().default(0),
    updatedAt: timestamptz('updated_at')
      .default(appNow())
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [unique().on(table.workspaceId, table.name)],
);

export const secretValue = pgTable('secret_value', {
  secretId: text('secret_id')
    .primaryKey()
    .references(() => secret.id, { onDelete: 'cascade' }),
  ciphertext: text('ciphertext').notNull(),
  storedAt: timestamptz('stored_at').default(appNow()).notNull(),
});

export const secretDataKey = pgTable('secret_data_key', {
  workspaceId: text('workspace_id').primaryKey(),
  keyId: text('key_id').notNull(),
  wrapped: text('wrapped').notNull(),
  issuedAt: timestamptz('issued_at').default(appNow()).notNull(),
});

export const runGrants = pgTable(
  'run_grants',
  {
    runId: text('run_id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    attempt: integer('attempt').notNull(),
    recipient: text('recipient'),
    fetchedByEgressId: text('fetched_by_egress_id'),
    leaseLost: boolean('lease_lost').notNull().default(false),
    endedAt: timestamptz('ended_at'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    index('run_grants_workspace_idx').on(table.workspaceId),
    index('run_grants_ended_idx').on(table.endedAt),
  ],
);

export const secretGrant = pgTable(
  'secret_grant',
  {
    runId: text('run_id')
      .notNull()
      .references(() => runGrants.runId, { onDelete: 'cascade' }),
    secretId: text('secret_id').notNull(),
    host: text('host').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.secretId, table.host] }),
  ],
);
