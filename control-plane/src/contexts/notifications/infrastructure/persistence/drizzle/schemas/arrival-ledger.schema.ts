import { jsonb, timestamptz } from '@platform/persistence/drizzle/columns';
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text } from 'drizzle-orm/pg-core';

export interface InboxAnnouncementRow {
  readonly person: string;
  readonly itemId: string;
  // When it last moved. Servers of the last version take that for the time it asked.
  readonly askedAt: string;
  // Missing from what a server of the last version wrote.
  readonly lastAskedAt?: string;
  // Apart from lastAskedAt, as a server that does not know it yet takes any other lastAskedAt for a new question, and would
  // announce the same failure at each of its counts. Missing from what such a server wrote.
  readonly lastToldAt?: string;
}

export const arrivalLedger = pgTable(
  'arrival_ledger',
  {
    workspaceId: text('workspace_id').primaryKey(),
    watching: jsonb('watching').$type<string[]>().notNull(),
    announced: jsonb('announced').$type<InboxAnnouncementRow[]>().notNull(),
    // Apart from the others, as a server of the version before takes what is announced for unopened. Null when only such servers counted.
    announcedOpened: jsonb('announced_opened').$type<InboxAnnouncementRow[]>(),
    sightedAt: timestamptz('sighted_at'),
    // The version of this row from which the last count began.
    sightedFrom: integer('sighted_from'),
    // Equals sighted_at unless a server of the version before, which knows neither column, made the last count.
    sightedFromAt: timestamptz('sighted_from_at'),
    recountRequestedAt: timestamptz('recount_requested_at'),
    jobAttempts: integer('job_attempts').notNull().default(0),
    jobDueAt: timestamptz('job_due_at'),
    waitingSince: timestamptz('waiting_since'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    index('arrival_ledger_recount_idx').on(table.recountRequestedAt),
    check(
      'arrival_ledger_job_attempts_not_negative',
      sql`${table.jobAttempts} >= 0`,
    ),
  ],
);
