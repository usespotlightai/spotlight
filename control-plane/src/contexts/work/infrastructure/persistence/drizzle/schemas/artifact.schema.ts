import { timestamptz } from '@platform/persistence/drizzle/columns';
import {
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  unique,
} from 'drizzle-orm/pg-core';

export const artifact = pgTable(
  'artifact',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id').notNull(),
    teamId: text('team_id').notNull(),
    // No foreign key: a team artifact outlives the private chat it came from.
    chatId: text('chat_id').notNull(),
    // Null only for one whose agent was deleted while private chats still outlived their agent.
    agentId: text('agent_id'),
    title: text('title').notNull(),
    // The one person who can open it. Null when its team can.
    readerId: text('reader_id'),
    version: integer('version').notNull().default(0),
  },
  (table) => [
    unique('artifact_chat_title_uidx').on(table.chatId, table.title),
    unique('artifact_workspace_id_uidx').on(table.workspaceId, table.id),
    index('artifact_agent_idx').on(table.agentId),
    index('artifact_team_idx').on(table.teamId),
  ],
);

export const artifactVersion = pgTable(
  'artifact_version',
  {
    artifactId: text('artifact_id')
      .notNull()
      .references(() => artifact.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    fileId: text('file_id').notNull(),
    name: text('name').notNull(),
    contentType: text('content_type').notNull(),
    size: integer('size').notNull(),
    runId: text('run_id').notNull(),
    publishedAt: timestamptz('published_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.artifactId, table.number] }),
    unique('artifact_version_file_uidx').on(table.fileId),
  ],
);
