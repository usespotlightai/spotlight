import { timestamptz } from '@platform/persistence/drizzle/columns';
import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
} from 'drizzle-orm/pg-core';

export interface ProbeRunnerRecord {
  readonly runnerId: string;
  readonly probedAt: string;
}

export const harnessHold = pgTable(
  'harness_hold',
  {
    workspaceId: text('workspace_id').notNull(),
    harness: text('harness').notNull(),
    cause: text('cause').notNull(),
    since: timestamptz('since').notNull(),
    until: timestamptz('until').notNull(),
    strikes: integer('strikes').notNull(),
    probeRunId: text('probe_run_id'),
    // With the time of that probe: a server from before this column lets a run through anew and leaves the runner of the last one here.
    probeRunner: jsonb('probe_runner').$type<ProbeRunnerRecord>(),
    probedAt: timestamptz('probed_at'),
    probePassedAt: timestamptz('probe_passed_at'),
    // Why the run was let through; read only while probe_run_id is set (R11-P3-91).
    probeTrigger: text('probe_trigger').notNull().default('expiry'),
    retryRequestedAt: timestamptz('retry_requested_at'),
    retryCooldownUntil: timestamptz('retry_cooldown_until'),
    retryFailures: integer('retry_failures').notNull().default(0),
    opensAt: timestamptz('opens_at').notNull(),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.harness] }),
    check(
      'harness_hold_cause_known',
      sql`${table.cause} in ('usage-limit', 'rejected-credential')`,
    ),
    check('harness_hold_strikes_positive', sql`${table.strikes} >= 1`),
    check(
      'harness_hold_retry_failures_counted',
      sql`${table.retryFailures} >= 0`,
    ),
    check(
      'harness_hold_probe_trigger_known',
      sql`${table.probeTrigger} in ('expiry', 'retry')`,
    ),
    check(
      'harness_hold_passed_probe',
      sql`${table.probePassedAt} is null or ${table.probeRunId} is not null`,
    ),
    check(
      'harness_hold_probe_whole',
      sql`(${table.probeRunId} is null) = (${table.probedAt} is null)`,
    ),
  ],
);
