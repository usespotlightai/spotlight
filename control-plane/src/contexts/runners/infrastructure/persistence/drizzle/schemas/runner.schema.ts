import { timestamptz } from '@platform/persistence/drizzle/columns';
import { SANDBOX_STATES } from '@runners/domain/lifecycles/sandbox.lifecycle';
import { RUNNER_WORK_KINDS } from '@runners/domain/value-objects/runner-work.vo';
import { TOKEN_HOLDER_KINDS } from '@runners/domain/value-objects/token-holder.vo';
import type { WorkingCopyRequirementParts } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export interface HostImageRecord {
  readonly image: string;
  readonly digest?: string;
  readonly isDefault: boolean;
  readonly release?: string;
  readonly harnesses: readonly {
    readonly id: string;
    readonly models: readonly string[];
    readonly version?: string;
  }[];
  readonly unavailableReason?: string;
}

export const runnerWorkKind = pgEnum('runner_work_kind', RUNNER_WORK_KINDS);
export const sandboxState = pgEnum('sandbox_state', SANDBOX_STATES);
export const tokenHolderKind = pgEnum('token_holder_kind', TOKEN_HOLDER_KINDS);

export const runnerTrust = pgTable(
  'runner_trust',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    key: text('key').notNull(),
    issuer: text('issuer').notNull(),
    subject: text('subject').notNull(),
    audience: text('audience').notNull(),
    labels: jsonb('labels').$type<string[]>().notNull().default([]),
    // The store the hosts' working copy hook keeps the working copies of runs in. Without one, Spotlight keeps them as archives.
    workingCopyStore: text('working_copy_store'),
    workingCopyBase: text('working_copy_base'),
    version: integer('version').notNull().default(0),
    createdAt: timestamptz('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('runner_trust_workspace_key_idx').on(
      table.workspaceId,
      table.key,
    ),
    check(
      'runner_trust_working_copy_base',
      sql`${table.workingCopyBase} is null or ${table.workingCopyStore} is not null`,
    ),
  ],
);

export const workspaceRunners = pgTable(
  'workspace_runners',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    trusts: jsonb('trusts').$type<string[]>().notNull().default([]),
    pools: jsonb('pools').$type<string[]>().notNull().default([]),
    workingCopyStore: text('working_copy_store'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    uniqueIndex('workspace_runners_workspace_idx').on(table.workspaceId),
  ],
);

export const runnerPool = pgTable(
  'runner_pool',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    key: text('key').notNull(),
    labels: jsonb('labels').$type<string[]>().notNull().default([]),
    maxRuns: integer('max_runs'),
    tokenHash: text('token_hash'),
    tokenVersion: integer('token_version'),
    provisionUrl: text('provision_url'),
    provisionSecret: text('provision_secret'),
    provisionSecretVersion: integer('provision_secret_version'),
    provisionEgress: text('provision_egress'),
    provisionEgressTraffic: text('provision_egress_traffic'),
    // The store the hosts' working copy hook keeps the working copies of runs in. Without one, Spotlight keeps them as archives.
    workingCopyStore: text('working_copy_store'),
    workingCopyBase: text('working_copy_base'),
    // Spotlight adds the platform pool to each workspace. The deployment gives its provision URL and secret, so the row keeps neither.
    platform: boolean('platform').notNull().default(false),
    disabled: boolean('disabled').notNull().default(false),
    // The platform pool takes runs that inject secrets, and checks and diffs, only when the operator allows them for the workspace.
    allowsSecrets: boolean('allows_secrets').notNull().default(false),
    allowsReviewWork: boolean('allows_review_work').notNull().default(false),
    version: integer('version').notNull().default(0),
    createdAt: timestamptz('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('runner_pool_workspace_key_idx').on(
      table.workspaceId,
      table.key,
    ),
    uniqueIndex('runner_pool_token_hash_idx').on(table.tokenHash),
    check(
      'runner_pool_one_mode',
      sql`case when ${table.platform} then ${table.tokenHash} is null and ${table.tokenVersion} is null and ${table.provisionUrl} is null and ${table.provisionSecret} is null and ${table.provisionSecretVersion} is null else (${table.tokenHash} is null) <> (${table.provisionUrl} is null) and (${table.provisionUrl} is null) = (${table.provisionSecret} is null) end`,
    ),
    check(
      'runner_pool_egress_pushes',
      sql`${table.provisionEgress} is null or ${table.provisionUrl} is not null or ${table.platform}`,
    ),
    // With the unique key per workspace, a workspace has at most one platform pool.
    check(
      'runner_pool_platform_key',
      sql`not ${table.platform} or ${table.key} = 'spotlight'`,
    ),
    check(
      'runner_pool_platform_unbounded',
      sql`not ${table.platform} or ${table.maxRuns} is null`,
    ),
    check(
      'runner_pool_working_copies_pull',
      sql`(${table.workingCopyBase} is null or ${table.workingCopyStore} is not null) and (${table.workingCopyStore} is null or ${table.tokenHash} is not null)`,
    ),
    check(
      'runner_pool_disabled_platform',
      sql`not ${table.disabled} or ${table.platform}`,
    ),
    check(
      'runner_pool_allows_platform',
      sql`(not ${table.allowsSecrets} and not ${table.allowsReviewWork}) or ${table.platform}`,
    ),
  ],
);

export const egress = pgTable(
  'egress',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    key: text('key').notNull(),
    url: text('url').notNull(),
    tokenHash: text('token_hash').notNull(),
    tokenVersion: integer('token_version'),
    version: integer('version').notNull().default(0),
    createdAt: timestamptz('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('egress_workspace_key_idx').on(table.workspaceId, table.key),
    uniqueIndex('egress_token_hash_idx').on(table.tokenHash),
  ],
);

export const usedToken = pgTable(
  'used_token',
  {
    holderKind: tokenHolderKind('holder_kind').notNull(),
    tokenHash: text('token_hash').notNull(),
    holderId: text('holder_id').notNull(),
    usedAt: timestamptz('used_at').defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.holderKind, table.tokenHash] })],
);

export const runner = pgTable(
  'runner',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    poolId: text('pool_id'),
    trustId: text('trust_id'),
    platform: boolean('platform').notNull().default(false),
    hostId: text('host_id'),
    entersSandboxId: text('enters_sandbox_id'),
    labels: jsonb('labels').$type<string[]>().notNull().default([]),
    tokenHash: text('token_hash').notNull(),
    egressTokenHash: text('egress_token_hash'),
    proxyCredentialHash: text('proxy_credential_hash'),
    harnesses: jsonb('harnesses').$type<string[]>().notNull().default([]),
    supportedModels: jsonb('supported_models')
      .$type<Record<string, string[]>>()
      .notNull()
      .default({}),
    harnessVersions: jsonb('harness_versions')
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    image: text('image'),
    isDefault: boolean('is_default').notNull().default(false),
    workKind: runnerWorkKind('work_kind'),
    workId: text('work_id'),
    claimBy: timestamptz('claim_by').notNull(),
    startedAt: timestamptz('started_at').notNull(),
    claimedAt: timestamptz('claimed_at'),
    lastHeartbeatAt: timestamptz('last_heartbeat_at'),
    egressRefusedAt: timestamptz('egress_refused_at'),
    endedAt: timestamptz('ended_at'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    uniqueIndex('runner_token_hash_idx').on(table.tokenHash),
    uniqueIndex('runner_egress_token_hash_idx').on(table.egressTokenHash),
    uniqueIndex('runner_proxy_credential_hash_idx').on(
      table.proxyCredentialHash,
    ),
    index('runner_pool_active_idx')
      .on(table.poolId)
      .where(sql`${table.endedAt} is null`),
    index('runner_work_idx')
      .on(table.workKind, table.workId)
      .where(sql`${table.endedAt} is null`),
    index('runner_workspace_active_idx')
      .on(table.workspaceId)
      .where(sql`${table.endedAt} is null`),
    index('runner_platform_ended_idx')
      .on(table.endedAt, table.id)
      .where(sql`${table.platform}`),
    check(
      'runner_whole_work',
      sql`(${table.workKind} is null) = (${table.workId} is null)`,
    ),
    check(
      'runner_one_credential_source',
      sql`(${table.poolId} is null) <> (${table.trustId} is null)`,
    ),
  ],
);

export const runnerHost = pgTable(
  'runner_host',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    poolId: text('pool_id'),
    trustId: text('trust_id'),
    name: text('name').notNull(),
    release: text('release').notNull(),
    containerRuntime: text('container_runtime').notNull(),
    capacity: integer('capacity').notNull(),
    running: jsonb('running').$type<string[]>().notNull().default([]),
    images: jsonb('images').$type<HostImageRecord[]>().notNull().default([]),
    sandboxes: jsonb('sandboxes').$type<string[]>().notNull().default([]),
    stopping: boolean('stopping').notNull().default(false),
    bootId: text('boot_id').notNull(),
    firstHeartbeatAt: timestamptz('first_heartbeat_at').notNull(),
    onlineSince: timestamptz('online_since').notNull(),
    lastHeartbeatAt: timestamptz('last_heartbeat_at').notNull(),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    check('runner_host_capacity_positive', sql`${table.capacity} > 0`),
    index('runner_host_workspace_idx').on(table.workspaceId),
    index('runner_host_pool_idx').on(table.poolId),
    index('runner_host_trust_idx').on(table.trustId),
    index('runner_host_last_heartbeat_idx').on(table.lastHeartbeatAt),
    check(
      'runner_host_one_credential_source',
      sql`(${table.poolId} is null) <> (${table.trustId} is null)`,
    ),
  ],
);

// The hosts of a pull pool or a trust all stopped reporting in, and Spotlight told the admins. One row for each pool or trust at a time.
export const hostOutage = pgTable(
  'host_outage',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    poolId: text('pool_id'),
    trustId: text('trust_id'),
    hosts: jsonb('hosts').$type<string[]>().notNull().default([]),
    since: timestamptz('since').notNull(),
    raisedAt: timestamptz('raised_at').notNull(),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    uniqueIndex('host_outage_pool_idx').on(table.poolId),
    uniqueIndex('host_outage_trust_idx').on(table.trustId),
    check(
      'host_outage_one_credential_source',
      sql`(${table.poolId} is null) <> (${table.trustId} is null)`,
    ),
  ],
);

export interface SandboxLeaseRecord {
  readonly kind: string;
  readonly holder: string;
  readonly person?: string;
  readonly port?: number;
  readonly renewedAt: string;
  // Of an archive. Servers from before runAttempt refuse a lease of a run that has it.
  readonly attempt?: number;
  readonly runAttempt?: number;
}

export interface SandboxWarmRecord {
  readonly lineId: string;
  readonly labelGroups: readonly (readonly string[])[];
  readonly image: string | null;
  readonly workingCopies?: WorkingCopyRequirementParts;
  readonly checkouts: readonly {
    readonly path: string;
    readonly setup: string | null;
  }[];
  readonly fingerprint: string;
}

export interface SandboxBaseRecord {
  readonly name: string;
  readonly from: string | null;
  readonly store: string;
  readonly requester: { readonly kind: string; readonly id: string };
  readonly repositories: readonly string[];
  readonly state: string;
  readonly error: string | null;
  readonly timings: {
    readonly open: number | null;
    readonly warm: number | null;
    readonly snapshot: number | null;
    readonly close: number | null;
  };
  readonly orderedAt: string;
  readonly claimedAt: string | null;
  readonly endedAt: string | null;
}

export const sandbox = pgTable(
  'sandbox',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    key: text('key'),
    hostId: text('host_id'),
    poolId: text('pool_id'),
    trustId: text('trust_id'),
    tokenHash: text('token_hash'),
    // Where the host opens the sandbox's working copy, and its base: the store of its pool or trust when it started.
    workingCopyStore: text('working_copy_store'),
    workingCopyBase: text('working_copy_base'),
    state: sandboxState('state').notNull(),
    leases: jsonb('leases').$type<SandboxLeaseRecord[]>().notNull().default([]),
    idleSince: timestamptz('idle_since'),
    hostMissedSince: timestamptz('host_missed_since'),
    startedAt: timestamptz('started_at').notNull(),
    goneAt: timestamptz('gone_at'),
    warm: jsonb('warm').$type<SandboxWarmRecord>(),
    base: jsonb('base').$type<SandboxBaseRecord>(),
    retiring: boolean('retiring').notNull().default(false),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    uniqueIndex('sandbox_open_key_idx')
      .on(table.workspaceId, table.key)
      .where(sql`${table.key} is not null and ${table.state} = 'open'`),
    index('sandbox_host_live_idx')
      .on(table.hostId)
      .where(sql`${table.state} <> 'gone'`),
    index('sandbox_idle_idx')
      .on(table.idleSince)
      .where(sql`${table.state} = 'open'`),
    index('sandbox_pool_idle_idx')
      .on(table.poolId)
      .where(sql`${table.state} <> 'gone' and ${table.idleSince} is not null`),
    index('sandbox_retiring_idx')
      .on(table.id)
      .where(sql`${table.retiring} and ${table.state} = 'open'`),
    index('sandbox_gone_idx').on(table.goneAt),
    uniqueIndex('sandbox_token_hash_idx').on(table.tokenHash),
    index('sandbox_requested_idx')
      .on(table.workspaceId, table.startedAt)
      .where(sql`${table.hostId} is null and ${table.state} = 'open'`),
    check(
      'sandbox_working_copies_placed',
      sql`(${table.workingCopyBase} is null or ${table.workingCopyStore} is not null) and (${table.workingCopyStore} is null or ${table.hostId} is not null)`,
    ),
    check(
      'sandbox_host_has_token',
      sql`(${table.hostId} is null) = (${table.tokenHash} is null)`,
    ),
    check(
      'sandbox_host_has_one_credential_source',
      sql`(${table.hostId} is null) = (${table.poolId} is null and ${table.trustId} is null) and (${table.poolId} is null or ${table.trustId} is null)`,
    ),
    check(
      'sandbox_gone_at_matches_state',
      sql`(${table.state} = 'gone') = (${table.goneAt} is not null)`,
    ),
    index('sandbox_warm_idx')
      .on(table.workspaceId, table.state)
      .where(sql`${table.warm} is not null`),
    check(
      'sandbox_warm_has_no_key',
      sql`${table.warm} is null or ${table.key} is null`,
    ),
    uniqueIndex('sandbox_base_building_idx')
      .on(
        table.workspaceId,
        sql`(${table.base}->>'store')`,
        sql`(${table.base}->>'name')`,
      )
      .where(sql`${table.base}->>'state' = 'building'`),
  ],
);

export interface ListeningPortRecord {
  readonly port: number;
  readonly address: string;
  readonly process: string;
  readonly command: readonly string[];
  readonly cwd: string;
  readonly title?: string | null;
}

export const sandboxPorts = pgTable('sandbox_ports', {
  sandboxId: text('sandbox_id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  ports: jsonb('ports').$type<ListeningPortRecord[]>().notNull(),
  version: integer('version').notNull().default(0),
});

export interface KeptServerRecord extends ListeningPortRecord {
  readonly label: string | null;
  readonly sandboxId: string;
}

export const keptServers = pgTable(
  'kept_servers',
  {
    workspaceId: text('workspace_id').notNull(),
    sandboxKey: text('sandbox_key').notNull(),
    servers: jsonb('servers').$type<KeptServerRecord[]>().notNull(),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    primaryKey({
      name: 'kept_servers_pkey',
      columns: [table.workspaceId, table.sandboxKey],
    }),
  ],
);
