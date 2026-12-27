import type { NotebooksPort } from '@agents/application/ports/notebooks.port';
import type { RunJournalReadingsPort } from '@runs/application/ports/run-journal-readings.port';
import type { RunUsageRecordedIntegrationEvent } from '@shared-kernel/application/integration-events/run-usage-recorded.integration-event';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { lastOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import type { DispatchChat } from '@work/application/services/dispatch-chat.service';
import type { NamedAgents } from '@work/application/services/named-agents.service';
import { WorkRequesters } from '@work/application/services/work-requesters';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { QUIET_AFTER_MS } from '@work/domain/services/session-renewal';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { SessionSize } from '@work/domain/value-objects/session-size.vo';

const AT_ONCE = 20;

export const RENEW_QUIET_EVERY_MS = 5 * 60 * 1000;

// Replaces the session of an agent's chat before it is full, or once it is large and nobody uses it.
export class SessionRenewals {
  constructor(
    private readonly chats: ChatRepository,
    private readonly dispatch: DispatchChat,
    private readonly agents: NamedAgents,
    private readonly notebooks: NotebooksPort,
    private readonly journals: RunJournalReaderPort,
    private readonly readings: RunJournalReadingsPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  // The run that summarized the chat has ended. Without a summary, the next session reads the messages again.
  async finished(chat: Chat, runId: RunId, at: Date): Promise<Chat> {
    const [setup, attempts] = await Promise.all([
      this.agents.setupFor(chat),
      this.journals.attemptsOfRun(runId),
    ]);
    const harness = setup?.harness ?? chat.harness;
    const summary = this.readings.lastWordsIn(attempts, null);

    if (!nonEmpty(summary)) {
      this.logger.warn(
        { chatId: chat.id.value, runId: runId.value },
        'Renewing the session of a chat without a summary',
      );
    }

    return harness
      ? chat.renewed({
          runId,
          summary,
          harness,
          notebookRevision: chat.scope.agent
            ? ((await this.notebooks.current(chat.scope.agent))?.revision ??
              null)
            : null,
          at,
        })
      : chat;
  }

  async onUsage(event: RunUsageRecordedIntegrationEvent): Promise<void> {
    const chatId = WorkRequesters.chatOf(event.requester);
    const { usage } = event;

    if (!chatId || !usage.known) {
      return;
    }

    const tokens = usage.contextOverflowed
      ? (usage.contextWindow ?? usage.contextTokens)
      : usage.contextTokens;

    if (tokens === null) {
      return;
    }

    await this.changed(chatId, (chat) =>
      chat.scope.agent
        ? this.dispatch.renewedUnlessQuiet(
            chat.recordSessionSize(
              RunId.of(event.runId),
              SessionSize.of(tokens, usage.contextWindow),
            ),
          )
        : Promise.resolve(chat),
    );
  }

  async renewQuiet(): Promise<void> {
    const before = new Date(this.clock.now().getTime() - QUIET_AFTER_MS);

    for await (const chatId of this.quietSince(before)) {
      await this.changed(chatId, async (chat) =>
        (await this.agents.worksByItself(chat))
          ? this.dispatch.renewed(chat)
          : chat,
      ).catch((error: unknown) => {
        this.logger.warn(
          { err: error, chatId: chatId.value },
          'Did not renew the quiet session of a chat',
        );
      });
    }
  }

  // All of them: those of a paused agent stay quiet, and must not hide the others.
  private async *quietSince(before: Date): AsyncGenerator<ChatId> {
    let after: ChatId | null = null;

    do {
      const page: readonly ChatId[] = await this.chats.quietSince(
        before,
        AT_ONCE,
        after,
      );

      yield* page;
      after = page.length === AT_ONCE ? (lastOf(page) ?? null) : null;
    } while (after);
  }

  private async changed(
    chatId: ChatId,
    change: (chat: Chat) => Promise<Chat>,
  ): Promise<void> {
    await this.transaction.inTransaction(async () => {
      const chat = await this.chats.find(chatId);
      const next = chat && (await change(chat));

      if (next && next !== chat) {
        await this.chats.save(next);
      }
    });
  }
}
