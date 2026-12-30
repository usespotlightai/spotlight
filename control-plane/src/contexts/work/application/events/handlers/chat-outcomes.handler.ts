import type { RunEndedIntegrationEvent } from '@shared-kernel/application/integration-events/run-ended.integration-event';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import type { AgentWakeUps } from '@work/application/services/agent-wake-ups.service';
import type { ChatDispatching } from '@work/application/services/dispatch-chat.service';
import {
  RunEndedFacts,
  type RunEndingReactions,
} from '@work/application/services/run-ending-reactions';
import type { SessionRenewals } from '@work/application/services/session-renewals.service';
import { WorkRequesters } from '@work/application/services/work-requesters';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatRunFailure } from '@work/domain/services/chat-run-failure';
import type { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import type { DispatchEndedBy } from '@work/domain/value-objects/dispatch-ending.vo';

// Whether the agent's last words change more than the run: they are news in a shared chat, and reopen a resolved one.
const heardWithoutMessages = (chat: Chat): boolean =>
  chat.resolvedAt !== null ||
  (chat.scope.isShared && !chat.currentWakeUp?.isQuiet) ||
  chat.currentWakeUp?.isQuiet === false;

export class ChatOutcomes implements RunEndingReactions {
  constructor(
    private readonly chats: ChatRepository,
    private readonly dispatch: ChatDispatching,
    private readonly journals: RunJournalReaderPort,
    private readonly renewals: Pick<SessionRenewals, 'finished'>,
    private readonly wakeUps: Pick<AgentWakeUps, 'toldOfLate'>,
  ) {}

  private readonly reactions: Record<
    DispatchEndedBy,
    (event: RunEndedIntegrationEvent) => Promise<void>
  > = {
    turn: (event) => this.completed(event),
    exhaustion: (event) => this.exhausted(event),
    cancellation: (event) => this.cancelled(event),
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

    if (found.purpose === 'summarizing') {
      await this.summarized(found, runId, event);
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
      lastWordsAt: heardWithoutMessages(chat)
        ? await this.journals.lastWordsReceivedAt(runId)
        : null,
      endedAt: RunEndedFacts.ending(event).endedAt,
      // A person stopped it, or Spotlight as it took too long to answer. The wake-up tells which.
      stopped: event.stopped,
    });

    await this.chats.save(
      ended.followsUp
        ? await this.dispatch.takenUp(ended.chat)
        : ended.chat.resolvedOnceItsQuestionIsOver(
            RunEndedFacts.ending(event).endedAt,
          ),
    );
  }

  private async exhausted(event: RunEndedIntegrationEvent): Promise<void> {
    const chat = await this.waiting(event);

    if (chat?.purpose === 'summarizing') {
      await this.summarized(chat, RunEndedFacts.runId(event), event);
      return;
    }

    if (chat) {
      await this.chats.save(
        this.failedIn(
          chat,
          event,
          ChatRunFailure.exhausted(event.attempt, RunEndedFacts.failure(event)),
        )
          .runEndedWithoutSession(RunEndedFacts.runId(event))
          .resolvedOnceItsQuestionIsOver(RunEndedFacts.ending(event).endedAt),
      );
    }
  }

  // Only a run that nobody waits for is cancelled while the chat still holds it.
  private async cancelled(event: RunEndedIntegrationEvent): Promise<void> {
    const chat = await this.waiting(event);

    const yielded = chat?.yields(RunEndedFacts.runId(event));

    if (yielded && yielded !== chat) {
      await this.chats.save(
        yielded.wantsFollowUp
          ? await this.dispatch.takenUp(yielded)
          : yielded.resolvedOnceItsQuestionIsOver(
              RunEndedFacts.ending(event).endedAt,
            ),
      );
    }
  }

  private async summarized(
    chat: Chat,
    runId: RunId,
    event: RunEndedIntegrationEvent,
  ): Promise<void> {
    const renewed = await this.renewals.finished(
      chat,
      runId,
      RunEndedFacts.ending(event).endedAt,
    );

    await this.chats.save(
      renewed.wantsFollowUp ? await this.dispatch.takenUp(renewed) : renewed,
    );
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

    const runId = RunEndedFacts.runId(event);

    return chat?.hasCurrentRun(runId)
      ? this.wakeUps.toldOfLate(chat, runId)
      : null;
  }
}
