import {
  AGENT_COLORS,
  AGENT_SHAPES,
} from '@agents/domain/value-objects/agent-look.vo';
import { AGENT_MANAGERS } from '@agents/domain/value-objects/agent-manager.vo';
import { TASK_FILINGS } from '@agents/domain/value-objects/task-policy.vo';
import {
  jsonb,
  literals,
  timestamptz,
} from '@platform/persistence/drizzle/columns';
import { EFFORTS } from '@shared-kernel/domain/value-objects/effort.vo';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  integer,
  pgTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export interface StoredRoutine {
  readonly key: string;
  readonly trigger:
    | {
        readonly kind: 'schedule';
        readonly cron: string;
        readonly timezone: string;
      }
    | {
        readonly kind: 'event';
        readonly event: string;
        readonly match: Readonly<Record<string, string>>;
      };
  readonly instruction: string;
}

export const agent = pgTable(
  'agent',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    key: text('key').notNull(),
    name: text('name').notNull(),
    role: text('role').notNull(),
    shape: text('shape', { enum: AGENT_SHAPES }).notNull(),
    color: text('color', { enum: AGENT_COLORS }).notNull(),
    prompt: text('prompt').notNull(),
    harness: text('harness'),
    model: text('model'),
    effort: text('effort', { enum: EFFORTS }),
    // Null: every repository of its team.
    repositories: text('repositories').array(),
    tools: text('tools').array().notNull(),
    // The keys of the lines it starts tasks on.
    taskLines: text('task_lines').array().notNull(),
    taskFiling: text('task_filing', { enum: TASK_FILINGS }).notNull(),
    maxOpenTasks: integer('max_open_tasks').notNull(),
    monthlyCeiling: integer('monthly_ceiling').notNull(),
    routines: jsonb('routines').$type<StoredRoutine[]>().notNull(),
    paused: boolean('paused').notNull(),
    pausedAt: timestamptz('paused_at'),
    managedBy: text('managed_by', { enum: AGENT_MANAGERS }).notNull(),
    createdAt: timestamptz('created_at').notNull(),
    version: integer('version').notNull().default(1),
  },
  (table) => [
    uniqueIndex('agent_team_key_idx').on(table.teamId, table.key),
    uniqueIndex('agent_workspace_name_idx').on(
      table.workspaceId,
      sql`lower(${table.name})`,
    ),
    check(
      'agent_known_values',
      sql`${table.shape} in (${literals(AGENT_SHAPES)}) and ${table.color} in (${literals(AGENT_COLORS)}) and ${table.taskFiling} in (${literals(TASK_FILINGS)}) and ${table.managedBy} in (${literals(AGENT_MANAGERS)})`,
    ),
    check(
      'agent_model_on_harness',
      sql`${table.harness} is not null or (${table.model} is null and ${table.effort} is null)`,
    ),
    check(
      'agent_limits_positive',
      sql`${table.maxOpenTasks} > 0 and ${table.monthlyCeiling} > 0`,
    ),
  ],
);
