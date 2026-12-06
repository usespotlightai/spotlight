import type { RunEndedIntegrationEvent } from '@shared-kernel/application/integration-events/run-ended.integration-event';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import type { ChatDispatching } from '@work/application/services/dispatch-chat.service';
import {
  RunEndedFacts,
  type RunEndingReactions,
} from '@work/application/services/run-ending-reactions';
import { WorkRequesters } from '@work/application/services/work-requesters';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatRunFailure } from '@work/domain/services/chat-run-failure';
import type { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import type { DispatchEndedBy } from '@work/domain/value-objects/dispatch-ending.vo';

export class ChatOutcomes implements RunEndingReactions {
  constructor(
    private readonly chats: ChatRepository,
    private readonly dispatch: ChatDispatching,
    private readonly journals: RunJournalReaderPort,
  ) {}

  private readonly reactions: Record<
    DispatchEndedBy,
    (event: RunEndedIntegrationEvent) => Promise<void>
  > = {
    turn: (event) => this.completed(event),
    exhaustion: (event) => this.exhausted(event),
    cancellation: () => Promise.resolve(),
  };

  async onRunEnded(event: RunEndedIntegrationEvent): Promise<void> {
    await this.reactions[RunEndedFacts.ending(event).endedBy](event);
  }

  private async completed(event: RunEndedIntegrationEvent): Promise<void> {
    const runId = RunEndedFacts.runId(event);
    const found = await this.waiting(event);

    if (!found) {
      return;
    }

    const chat = this.failedIn(
      found,
      event,
      ChatRunFailure.of(RunEndedFacts.result(event)),
    );
    const ended = chat.runEnded(runId, {
      session: RunEndedFacts.session(event),
      claimedBy: RunEndedFacts.claimedBy(event),
      lastWordsAt: chat.resolvedAt
        ? await this.journals.lastWordsReceivedAt(runId)
        : null,
      endedAt: RunEndedFacts.ending(event).endedAt,
    });

    await this.chats.save(
      ended.followsUp ? await this.dispatch.takenUp(ended.chat) : ended.chat,
    );
  }

  private async exhausted(event: RunEndedIntegrationEvent): Promise<void> {
    const chat = await this.waiting(event);

    if (chat) {
      await this.chats.save(
        this.failedIn(
          chat,
          event,
          ChatRunFailure.exhausted(event.attempt, RunEndedFacts.failure(event)),
        ).runEndedWithoutSession(RunEndedFacts.runId(event)),
      );
    }
  }

  private failedIn(
    chat: Chat,
    event: RunEndedIntegrationEvent,
    reason: ChatMessageBody | null,
  ): Chat {
    return reason
      ? chat.runFailed(
          RunEndedFacts.runId(event),
          reason,
          RunEndedFacts.ending(event).endedAt,
        )
      : chat;
  }

  private async waiting(event: RunEndedIntegrationEvent): Promise<Chat | null> {
    const chatId = WorkRequesters.chatOf(event.requester);

    if (!chatId) {
      return null;
    }

    const chat = await this.chats.find(chatId);

    return chat?.hasCurrentRun(RunEndedFacts.runId(event)) ? chat : null;
  }
}
