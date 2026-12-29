import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { PERSON_READER } from '@identity/application/ports/person-reader.port';
import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import type { RunProgressPort } from '@runs/application/ports/run-progress.port';
import { RUN_PROGRESS } from '@runs/application/ports/run-progress.port';
import { distinct } from '@shared-kernel/domain/distinct';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type {
  AgentAsk,
  AgentPresence,
  AgentPresenceReaderPort,
} from '@work/application/ports/agent-presence-reader.port';
import { chatProgress, chatUnread } from '@work/domain/services/chat-inbox';
import { AgentQuestion } from '@work/domain/value-objects/agent-question';
import {
  chatInboxFacts,
  chatInboxFactsOf,
  sharedChatNoticeAt,
} from '@work/infrastructure/persistence/drizzle/readers/chat-inbox-state';
import { currentRunsOf } from '@work/infrastructure/persistence/drizzle/readers/current-progress';
import {
  chat,
  chatReading,
  type WakeUpRow,
} from '@work/infrastructure/persistence/drizzle/schemas/chat.schema';
import { notice } from '@work/infrastructure/persistence/drizzle/schemas/notice.schema';
import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';

const asDate = (value: string): Date => new Date(value);

// When the last thing in the chat was a run that failed.
const failedAt = sql<Date | null>`(select case when "last"."kind"::text = 'failed' then "last"."at" end from "chat_message" "last" where "last"."chat_id" = "chat"."id" and "last"."kind"::text not in ('noted', 'look-skipped') order by "last"."position" desc limit 1)`;

const mergedAt = sql<Date | null>`(select max("ended"."at") from "chat_message" "ended" where "ended"."chat_id" = "chat"."id" and "ended"."kind"::text = 'task-ended' and "ended"."task_ending"->>'state' = 'completed' and jsonb_array_length("ended"."task_ending"->'pullRequests') > 0)`;

const wokenBy = sql<WakeUpRow | null>`(select "woken"."wake_up" from "chat_message" "woken" where "woken"."chat_id" = "chat"."id" and "woken"."kind"::text = 'wake-up' order by "woken"."position" desc limit 1)`;

const latest = (times: readonly (Date | null)[]): Date | null =>
  times.reduce(
    (newest, each) =>
      each !== null && (newest === null || each > newest) ? each : newest,
    null,
  );

const askOf = (
  id: string | null,
  people: Awaited<ReturnType<PersonReaderPort['findMany']>>,
): AgentAsk => ({
  of: nonEmpty(id) ? UserId.of(id) : null,
  name: nonEmpty(id) ? (people.get(id)?.name ?? null) : null,
});

@Injectable()
export class DrizzleAgentPresenceReader implements AgentPresenceReaderPort {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDatabase,
    @Inject(PERSON_READER) private readonly people: PersonReaderPort,
    @Inject(RUN_PROGRESS) private readonly progress: RunProgressPort,
  ) {}

  async of(
    agents: readonly AgentId[],
    viewer: UserId,
  ): Promise<ReadonlyMap<string, AgentPresence>> {
    if (agents.length === 0) {
      return new Map();
    }

    const rows = await this.db
      .select({
        chat,
        waiting: chatInboxFacts.waiting,
        lastNoticeAt: sharedChatNoticeAt(viewer, chatInboxFacts.lastNoticeAt),
        readAt: chatReading.readAt,
        failedAt: failedAt.mapWith(asDate),
        mergedAt: mergedAt.mapWith(asDate),
        wokenBy,
      })
      .from(chat)
      .leftJoin(
        chatReading,
        and(
          eq(chatReading.chatId, chat.id),
          eq(chatReading.personId, viewer.value),
        ),
      )
      .where(
        and(
          inArray(
            chat.agentId,
            agents.map((each) => each.value),
          ),
          ne(chat.scope, 'private'),
        ),
      )
      .orderBy(desc(chat.updatedAt), desc(chat.id));
    const currentRunOf = await currentRunsOf(
      this.progress,
      rows.map((row) => row.chat.currentRunId),
    );
    const starters = await this.peopleOf(
      rows.map((row) => row.chat.startedById),
    );
    const asks = await this.asksIn([
      ...new Set(rows.map((row) => row.chat.teamId)),
    ]);

    return new Map(
      agents.map((agent) => {
        const own = rows.filter((row) => row.chat.agentId === agent.value);
        const main = own.find((row) => row.chat.scope === 'main');

        return [
          agent.value,
          {
            mainChatId: main?.chat.id ?? null,
            unread: main ? chatUnread(main) : false,
            atWork: own.flatMap((row) => {
              const facts = chatInboxFactsOf({ ...row.chat, ...row });
              const progress = facts.hasCurrentRun
                ? chatProgress(
                    facts,
                    currentRunOf(row.chat.currentRunId).reading,
                  )
                : null;

              return progress
                ? [
                    {
                      progress,
                      about: this.aboutOf(row),
                      thread:
                        row.chat.scope === 'thread'
                          ? askOf(row.chat.startedById, starters)
                          : null,
                    },
                  ]
                : [];
            }),
            asks: own.flatMap((row) => asks.get(row.chat.id) ?? []),
            failedAt: latest(own.map((row) => row.failedAt)),
            mergedAt: latest(own.map((row) => row.mergedAt)),
          },
        ];
      }),
    );
  }

  // What the inbox still shows of them, by chat.
  private async asksIn(
    teams: readonly string[],
  ): Promise<ReadonlyMap<string, AgentPresence['asks']>> {
    const open =
      teams.length === 0
        ? []
        : await this.db
            .select({ subject: notice.subject, addressee: notice.addresseeId })
            .from(notice)
            .where(
              and(
                inArray(notice.teamId, [...teams]),
                eq(notice.form, 'asked'),
                isNull(notice.resolvedAt),
              ),
            );
    const people = await this.peopleOf(open.map(({ addressee }) => addressee));
    const byChat = new Map<string, AgentPresence['asks']>();

    for (const { subject, addressee } of open) {
      const chatId = AgentQuestion.chatOf(subject);

      if (nonEmpty(chatId)) {
        byChat.set(chatId, [
          ...(byChat.get(chatId) ?? []),
          askOf(addressee, people),
        ]);
      }
    }

    return byChat;
  }

  // Not what a person wrote: the title of a thread that somebody started can be their own words.
  private aboutOf(row: {
    readonly chat: typeof chat.$inferSelect;
    readonly wokenBy: WakeUpRow | null;
  }): string | null {
    if (row.chat.scope === 'thread' && row.chat.startedById === null) {
      return row.chat.title;
    }

    return row.chat.scope === 'main' && row.chat.currentRunPurpose === 'waking'
      ? (firstOf(row.wokenBy?.causes ?? [])?.subject ?? null)
      : null;
  }

  private peopleOf(
    ids: readonly (string | null)[],
  ): ReturnType<PersonReaderPort['findMany']> {
    return this.people.findMany(
      distinct(ids.flatMap((id) => (nonEmpty(id) ? [UserId.of(id)] : []))),
    );
  }
}
