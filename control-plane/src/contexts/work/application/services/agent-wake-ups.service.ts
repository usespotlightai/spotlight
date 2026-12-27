import type { AgentSpendingPort } from '@agents/application/ports/agent-spending.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { RunsPort } from '@runs/application/ports/runs.port';
import type { WakeUpAdmittedIntegrationEvent } from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ChatDispatching } from '@work/application/services/dispatch-chat.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { ChatWakeUp } from '@work/domain/value-objects/chat-wake-up.vo';

// Gives each wake-up of an agent a run in the chat it belongs to, and tells the agent how it went.
export class AgentWakeUps {
  constructor(
    private readonly chats: ChatRepository,
    private readonly dispatch: ChatDispatching,
    private readonly wakeUps: WakeUpsPort,
    private readonly spending: AgentSpendingPort,
    private readonly runs: RunsPort,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async onAdmitted(event: WakeUpAdmittedIntegrationEvent): Promise<void> {
    const woken = await this.transaction.inTransaction(async () => {
      const place = await this.placeOf(event);

      if (!place) {
        return false;
      }

      const { chat } = place;

      const waking = chat.woken(
        ChatWakeUp.of({
          reference: event.wakeUpId,
          trust: event.trust,
          causes: event.causes,
        }),
        this.clock.now(),
      );

      if (waking !== chat) {
        await this.stored(
          waking.wantsFollowUp ? await this.dispatch.takenUp(waking) : waking,
          place.isNew,
        );
      }

      return true;
    });

    if (!woken) {
      await this.wakeUps.cancel(event.wakeUpId);
    }
  }

  // Before the run is enqueued, so that the agent knows its cost and its end by the run.
  async starting(chat: Chat, runId: RunId): Promise<void> {
    const wakeUp = chat.wakeUpOf(runId);

    if (wakeUp) {
      await this.wakeUps.start(wakeUp.reference, runId);
    }

    if (chat.purpose === 'summarizing' && chat.scope.agent) {
      await this.spending.charge({ agentId: chat.scope.agent, runId });
    }
  }

  async ended(chatId: ChatId, runId: RunId, answered: boolean): Promise<void> {
    const wakeUp = (await this.chats.find(chatId))?.wakeUpOf(runId);

    if (wakeUp) {
      await this.wakeUps.ended(
        runId,
        !answered ? 'failed' : wakeUp.isQuiet ? 'quiet' : 'spoke',
      );
    }
  }

  async causesOf(chatId: ChatId, runId: RunId): Promise<ChatWakeUp['causes']> {
    return (await this.chats.find(chatId))?.wakeUpOf(runId)?.causes ?? [];
  }

  // A person does not wait behind a run that nobody asked for. One that has begun takes the message instead. The chat
  // hears of the cancelled run like of any other that ended, and turns to the person then.
  async letPersonGoFirst(chatId: ChatId): Promise<void> {
    const chat = await this.chats.find(chatId);

    if (chat?.currentRunId && chat.delaysAPerson) {
      await this.runs.cancelIfQueued(
        chat.currentRunId,
        'A person wrote, and goes first.',
      );
    }
  }

  private stored(chat: Chat, isNew: boolean): Promise<void> {
    return isNew ? this.chats.add(chat) : this.chats.save(chat);
  }

  private async placeOf(
    event: WakeUpAdmittedIntegrationEvent,
  ): Promise<{ readonly chat: Chat; readonly isNew: boolean } | null> {
    const { agentId, place } = event;

    if (place.kind === 'outside') {
      return this.threadOf(event);
    }

    const chat =
      place.kind === 'main'
        ? await this.chats.mainOf(AgentId.of(agentId))
        : nonEmpty(place.reference)
          ? await this.chats.find(ChatId.of(place.reference))
          : null;

    return chat && { chat, isNew: false };
  }

  // One thread for each wake-up, named by it, so that hearing of it again finds the same one.
  private async threadOf(
    event: WakeUpAdmittedIntegrationEvent,
  ): Promise<{ readonly chat: Chat; readonly isNew: boolean }> {
    const id = ChatId.of(event.wakeUpId);
    const known = await this.chats.find(id);

    return known
      ? { chat: known, isNew: false }
      : {
          chat: Chat.openThread({
            id,
            workspaceId: WorkspaceId.of(event.workspaceId),
            teamId: TeamId.of(event.teamId),
            agent: AgentId.of(event.agentId),
            title: ChatTitle.openedWith(
              event.causes[0]?.subject ?? 'Something happened',
            ),
            now: this.clock.now(),
          }),
          isNew: true,
        };
  }
}
