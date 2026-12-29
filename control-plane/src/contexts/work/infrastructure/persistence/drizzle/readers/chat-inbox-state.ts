import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ChatInboxFacts } from '@work/domain/services/chat-inbox';
import { chat } from '@work/infrastructure/persistence/drizzle/schemas/chat.schema';
import { type SQL, sql } from 'drizzle-orm';

const chatWaiting = sql<boolean>`exists (select 1 from "chat_message" where "chat_message"."chat_id" = "chat"."id" and "chat_message"."kind" in ('message', 'happened', 'greeting', 'wake-up', 'decided') and "chat_message"."acknowledged_at" is null)`;

const chatHasCurrentRun = sql<boolean>`${chat.currentRunId} is not null`;

export const chatRunningWhere = sql<boolean>`(${chatHasCurrentRun} or ${chatWaiting})`;

export const chatResolvedWhere = sql<boolean>`(${chat.resolvedAt} is not null and not ${chatRunningWhere})`;

export const chatUnresolvedWhere = sql<boolean>`(not ${chatResolvedWhere})`;

export const chatInboxFacts = {
  waiting: chatWaiting,
  lastNoticeAt:
    sql<Date | null>`(select max("chat_message"."at") from "chat_message" where "chat_message"."chat_id" = "chat"."id" and ("chat_message"."kind" in ('proposed', 'opened', 'happened', 'failed', 'approval') or ("chat_message"."kind" = 'task-ended' and "chat_message"."task_ending"->>'by' is distinct from "chat"."started_by_id")))`.mapWith(
      (value: string) => new Date(value),
    ),
};

// What is new to a person in a chat that a team shares: what others write there, and what the agent says.
export const sharedChatNoticeAt = (
  person: UserId,
  ofPrivate: SQL<Date | null>,
): SQL<Date | null> =>
  sql<Date | null>`case when ${chat.scope} = 'private' then ${ofPrivate} else greatest(${chat.lastWordsAt}, (select max("chat_message"."at") from "chat_message" where "chat_message"."chat_id" = "chat"."id" and "chat_message"."kind" not in ('greeting', 'noted', 'wake-up', 'renewed', 'look-skipped', 'decided') and "chat_message"."author_id" is distinct from ${person.value})) end`.mapWith(
    (value: string) => new Date(value),
  );

export const chatInboxFactsOf = (row: {
  readonly currentRunId: string | null;
  readonly resolvedAt: Date | null;
  readonly readAt: Date | null;
  readonly waiting: boolean;
  readonly lastNoticeAt: Date | null;
}): ChatInboxFacts => ({
  hasCurrentRun: row.currentRunId !== null,
  waiting: row.waiting,
  readAt: row.readAt,
  lastNoticeAt: row.lastNoticeAt,
  resolvedAt: row.resolvedAt,
});
