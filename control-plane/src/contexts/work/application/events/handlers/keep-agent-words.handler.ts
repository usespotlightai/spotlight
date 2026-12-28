import type { RunJournalReadingsPort } from '@runs/application/ports/run-journal-readings.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { ChatRepliesPort } from '@work/application/ports/chat-replies.port';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import type { AgentInbox } from '@work/application/services/agent-inbox.service';
import type { ChatRunEnded } from '@work/domain/events/chat-run-ended.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';

// Keeps what a named agent said, so that it can find it again after its session was renewed.
export class KeepAgentWords {
  constructor(
    private readonly chats: ChatRepository,
    private readonly journals: RunJournalReaderPort,
    private readonly readings: RunJournalReadingsPort,
    private readonly replies: ChatRepliesPort,
    private readonly inbox: Pick<AgentInbox, 'said'>,
  ) {}

  async on(event: ChatRunEnded): Promise<void> {
    const chat = await this.chats.find(event.chatId);
    const summarized = chat?.messages.some(
      (message) => message.renewal && message.runId?.equals(event.runId),
    );

    if (!chat?.scope.agent || summarized || !event.keptSession) {
      return;
    }

    const [body, at] = await Promise.all([
      this.journals
        .attemptsOfRun(event.runId)
        .then((attempts) => this.readings.lastWordsIn(attempts, null)),
      this.journals.lastWordsReceivedAt(event.runId),
    ]);

    if (nonEmpty(body) && at && !chat.wakeUpOf(event.runId)?.isQuiet) {
      await this.replies.record({
        chatId: chat.id,
        runId: event.runId,
        body,
        at,
      });
      if (!chat.greetedIn(event.runId)) {
        await this.inbox.said(chat, body, at);
      }
    }
  }
}
