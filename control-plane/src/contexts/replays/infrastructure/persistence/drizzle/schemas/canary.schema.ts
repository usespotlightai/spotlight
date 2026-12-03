import { timestamptz } from '@platform/persistence/drizzle/columns';
import type { CanaryApproval } from '@replays/domain/aggregates/canary.aggregate';
import type { CanaryReading } from '@replays/domain/services/canary-reading';
import {
  CANARY_AIMS,
  CANARY_ENDINGS,
  CANARY_PASSES,
  CANARY_STATES,
} from '@replays/domain/value-objects/canary-state';
import { sql } from 'drizzle-orm';
import {
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const canaryState = pgEnum('canary_state', CANARY_STATES);

export const canaryEnding = pgEnum('canary_ending', CANARY_ENDINGS);

export const canaryPass = pgEnum('canary_pass', CANARY_PASSES);

export const canaryAim = pgEnum('canary_aim', CANARY_AIMS);

// Dates in a stored reading are not read back as dates: it keeps none.
export type CanaryReadingRow = CanaryReading;

export type CanaryApprovalRow =
  | { readonly by: 'person'; readonly userId: string }
  | Extract<CanaryApproval, { by: 'review' | 'spotlight' }>;

export const canary = pgTable(
  'canary',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    lineId: text('line_id').notNull(),
    stationId: text('station_id').notNull(),
    pullRequestId: text('pull_request_id').notNull(),
    searchId: text('search_id').notNull(),
    candidateId: text('candidate_id').notNull(),
    basedOn: text('based_on').notNull(),
    proposing: text('proposing').notNull(),
    commit: text('commit'),
    aim: canaryAim('aim').notNull(),
    share: doublePrecision('share').notNull(),
    margin: doublePrecision('margin').notNull(),
    harmMargin: doublePrecision('harm_margin').notNull(),
    alpha: doublePrecision('alpha').notNull(),
    decidableBy: timestamptz('decidable_by').notNull(),
    endsAt: timestamptz('ends_at').notNull(),
    onPass: canaryPass('on_pass').notNull(),
    ceiling: doublePrecision('ceiling').notNull(),
    currency: text('currency').notNull(),
    approval: jsonb('approval').$type<CanaryApprovalRow>().notNull(),
    startedAt: timestamptz('started_at').notNull(),
    state: canaryState('state').notNull(),
    endedAt: timestamptz('ended_at'),
    ending: canaryEnding('ending'),
    endedBy: text('ended_by'),
    reading: jsonb('reading').$type<CanaryReadingRow>(),
    readAt: timestamptz('read_at'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    uniqueIndex('canary_running_station_idx')
      .on(table.stationId)
      .where(sql`${table.state} = 'running'`),
    index('canary_pull_request_idx').on(table.pullRequestId),
    index('canary_team_started_idx').on(table.teamId, table.startedAt),
    index('canary_line_started_idx').on(table.lineId, table.startedAt),
  ],
);
