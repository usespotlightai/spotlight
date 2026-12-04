import { JOB_FUNCTIONS } from '@identity/domain/value-objects/job-function.vo';
import { TEAM_ORIGINS } from '@identity/domain/value-objects/team-origin.vo';
import { TOKEN_SCOPES } from '@identity/domain/value-objects/token-scope.vo';
import { WORKSPACE_ROLES } from '@identity/domain/value-objects/workspace-role.vo';
import { user } from '@identity/infrastructure/persistence/drizzle/schemas/auth.schema';
import { appNow, timestamptz } from '@platform/persistence/drizzle/columns';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const workspaceRole = pgEnum('workspace_role', WORKSPACE_ROLES);

export const jobFunction = pgEnum('job_function', JOB_FUNCTIONS);

export const teamOrigin = pgEnum('team_origin', TEAM_ORIGINS);

export const workspaceTokenScope = pgEnum(
  'workspace_token_scope',
  TOKEN_SCOPES,
);

export const workspace = pgTable('workspace', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  outboundHosts: text('outbound_hosts').array().notNull().default([]),
  firstTeamPending: boolean('first_team_pending').notNull().default(false),
  version: integer('version').default(0).notNull(),
  createdAt: timestamptz('created_at').default(appNow()).notNull(),
  updatedAt: timestamptz('updated_at')
    .default(appNow())
    .$onUpdate(() => new Date())
    .notNull(),
});

export const workspaceMember = pgTable(
  'workspace_member',
  {
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    role: workspaceRole('role').notNull(),
    createdAt: timestamptz('created_at').default(appNow()).notNull(),
    suspendedAt: timestamptz('suspended_at'),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.userId] }),
    index('workspace_member_user_idx').on(table.userId),
  ],
);

export const signupSurvey = pgTable(
  'signup_survey',
  {
    workspaceId: text('workspace_id')
      .primaryKey()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    respondentId: text('respondent_id').references(() => user.id),
    jobFunction: jobFunction('job_function').notNull(),
    referralSource: text('referral_source'),
    createdAt: timestamptz('created_at').default(appNow()).notNull(),
  },
  (table) => [index('signup_survey_respondent_idx').on(table.respondentId)],
);

export const team = pgTable(
  'team',
  {
    id: text('id').primaryKey(),
    key: text('key').notNull(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    origin: teamOrigin('origin').notNull(),
    version: integer('version').default(0).notNull(),
    createdAt: timestamptz('created_at').default(appNow()).notNull(),
    updatedAt: timestamptz('updated_at')
      .default(appNow())
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex('team_workspace_key_idx').on(table.workspaceId, table.key),
    unique('team_workspace_id_id_key').on(table.workspaceId, table.id),
  ],
);

export const teamMember = pgTable(
  'team_member',
  {
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id),
    createdAt: timestamptz('created_at').default(appNow()).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.teamId, table.userId] }),
    foreignKey({
      name: 'team_member_team_fk',
      columns: [table.workspaceId, table.teamId],
      foreignColumns: [team.workspaceId, team.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'team_member_workspace_member_fk',
      columns: [table.workspaceId, table.userId],
      foreignColumns: [workspaceMember.workspaceId, workspaceMember.userId],
    }),
    index('team_member_user_idx').on(table.userId),
  ],
);

export const workspaceInvite = pgTable(
  'workspace_invite',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    email: text('email').notNull(),
    role: workspaceRole('role').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    invitedById: text('invited_by_id').references(() => user.id),
    invitedAt: timestamptz('invited_at').default(appNow()).notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    acceptedAt: timestamptz('accepted_at'),
    acceptedById: text('accepted_by_id').references(() => user.id),
    revokedAt: timestamptz('revoked_at'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    uniqueIndex('workspace_invite_workspace_email_idx')
      .on(table.workspaceId, sql`lower(${table.email})`)
      .where(sql`${table.acceptedAt} is null and ${table.revokedAt} is null`),
    index('workspace_invite_invited_by_idx').on(table.invitedById),
    index('workspace_invite_accepted_by_idx').on(table.acceptedById),
    index('workspace_invite_workspace_idx').on(
      table.workspaceId,
      table.invitedAt,
    ),
    check('workspace_invite_role', sql`${table.role} <> 'owner'`),
    check(
      'workspace_invite_accepted_by',
      sql`${table.acceptedById} is null or ${table.acceptedAt} is not null`,
    ),
    check(
      'workspace_invite_ended_once',
      sql`not (${table.acceptedAt} is not null and ${table.revokedAt} is not null)`,
    ),
  ],
);

export const workspaceInviteTeam = pgTable(
  'workspace_invite_team',
  {
    inviteId: text('invite_id')
      .notNull()
      .references(() => workspaceInvite.id, { onDelete: 'cascade' }),
    teamId: text('team_id').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.inviteId, table.teamId] }),
    index('workspace_invite_team_team_idx').on(table.teamId),
  ],
);

export const workspaceToken = pgTable(
  'workspace_token',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    scopes: workspaceTokenScope('scopes').array().notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    issuedById: text('issued_by_id').notNull(),
    issuedAt: timestamptz('issued_at').notNull(),
    expiresAt: timestamptz('expires_at'),
    issuedByTrustId: text('issued_by_trust_id'),
    trustVersion: integer('trust_version'),
    runId: text('run_id'),
    runAttempt: integer('run_attempt'),
    version: integer('version').default(0).notNull(),
  },
  (table) => [
    uniqueIndex('workspace_token_workspace_name_idx')
      .on(table.workspaceId, table.name)
      .where(sql`${table.issuedByTrustId} is null and ${table.runId} is null`),
    index('workspace_token_run_id_idx').on(table.runId),
    index('workspace_token_issued_by_trust_id_idx').on(table.issuedByTrustId),
    check(
      'workspace_token_trust_version',
      sql`(${table.issuedByTrustId} is null) = (${table.trustVersion} is null)`,
    ),
    check(
      'workspace_token_run_attempt',
      sql`(${table.runId} is null) = (${table.runAttempt} is null)`,
    ),
    check(
      'workspace_token_issued_once',
      sql`${table.issuedByTrustId} is null or ${table.runId} is null`,
    ),
    index('workspace_token_issued_expiry_idx')
      .on(table.expiresAt)
      .where(
        sql`${table.issuedByTrustId} is not null or ${table.runId} is not null`,
      ),
  ],
);

export const oidcTrust = pgTable(
  'oidc_trust',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspace.id, { onDelete: 'restrict' }),
    key: text('key').notNull(),
    issuer: text('issuer').notNull(),
    audience: text('audience').notNull(),
    subject: text('subject').notNull(),
    claims: jsonb('claims')
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    scopes: workspaceTokenScope('scopes').array().notNull(),
    lifetimeMinutes: integer('lifetime_minutes').notNull(),
    description: text('description').notNull().default(''),
    createdById: text('created_by_id').notNull(),
    createdAt: timestamptz('created_at').default(appNow()).notNull(),
    version: integer('version').default(0).notNull(),
    grantVersion: integer('grant_version').default(0).notNull(),
  },
  (table) => [
    check(
      'oidc_trust_lifetime_minutes_positive',
      sql`${table.lifetimeMinutes} > 0`,
    ),
    unique('oidc_trust_workspace_id_id_key').on(table.workspaceId, table.id),
    uniqueIndex('oidc_trust_workspace_key_idx').on(
      table.workspaceId,
      table.key,
    ),
  ],
);

export const oidcTrustUsage = pgTable(
  'oidc_trust_usage',
  {
    trustId: text('trust_id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    lastIssuedAt: timestamptz('last_issued_at').notNull(),
  },
  (table) => [
    foreignKey({
      name: 'oidc_trust_usage_trust_fk',
      columns: [table.workspaceId, table.trustId],
      foreignColumns: [oidcTrust.workspaceId, oidcTrust.id],
    }).onDelete('cascade'),
  ],
);
