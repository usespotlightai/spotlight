import { timestamptz } from '@platform/persistence/drizzle/columns';
import { GOAL_STATES } from '@work/domain/lifecycles/goal.lifecycle';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
} from 'drizzle-orm/pg-core';

export const goalState = pgEnum('goal_state', GOAL_STATES);

export const goal = pgTable(
  'goal',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    agentId: text('agent_id').notNull(),
    // Where people agreed on it.
    chatId: text('chat_id').notNull(),
    proposedByRunId: text('proposed_by_run_id').notNull(),
    title: text('title').notNull(),
    doneWhen: text('done_when').notNull(),
    lineIds: text('line_ids').array().notNull(),
    budgetDollars: integer('budget_dollars').notNull(),
    // Other terms that the agent asks a person to approve. All or none.
    wantedDoneWhen: text('wanted_done_when'),
    wantedLineIds: text('wanted_line_ids').array(),
    wantedBudgetDollars: integer('wanted_budget_dollars'),
    plan: text('plan').notNull(),
    state: goalState('state').notNull(),
    approvedById: text('approved_by_id'),
    report: text('report'),
    proposedAt: timestamptz('proposed_at').notNull(),
    endedAt: timestamptz('ended_at'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    index('goal_team_idx').on(table.teamId, table.proposedAt),
    index('goal_agent_idx').on(table.agentId),
    check(
      'goal_wants_all_terms_or_none',
      sql`(${table.wantedDoneWhen} is null) = (${table.wantedLineIds} is null) and (${table.wantedDoneWhen} is null) = (${table.wantedBudgetDollars} is null)`,
    ),
    check(
      'goal_has_an_approver_once_approved',
      sql`(${table.state}::text in ('proposed', 'dismissed')) = (${table.approvedById} is null)`,
    ),
    check(
      'goal_reports_once_achieved',
      sql`(${table.state}::text = 'achieved') = (${table.report} is not null)`,
    ),
  ],
);

// The tasks that were started for a goal. It keeps those that somebody deleted, since what they cost still counts.
export const goalTask = pgTable(
  'goal_task',
  {
    goalId: text('goal_id')
      .notNull()
      .references(() => goal.id, { onDelete: 'cascade' }),
    taskId: text('task_id').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.goalId, table.taskId] }),
    index('goal_task_task_idx').on(table.taskId),
  ],
);
