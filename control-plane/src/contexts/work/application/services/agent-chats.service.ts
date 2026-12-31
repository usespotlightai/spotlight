import type { WakeUpPlaceView } from '@agents/application/contracts/wake-up.contract';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import type { AgentActiveAgainIntegrationEvent } from '@shared-kernel/application/integration-events/agent-active-again.integration-event';
import type { AgentRestEndedIntegrationEvent } from '@shared-kernel/application/integration-events/agent-rest-ended.integration-event';
import type { RoutineCancelledIntegrationEvent } from '@shared-kernel/application/integration-events/routine-cancelled.integration-event';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { eachOnItsOwn } from '@shared-kernel/application/services/each-on-its-own';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { DispatchChat } from '@work/application/services/dispatch-chat.service';
import type { NamedAgents } from '@work/application/services/named-agents.service';
import { placeOfTasksFrom } from '@work/application/services/place-of-tasks';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatWakeUpMissed } from '@work/domain/events/chat-wake-up-missed.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';

export interface OwnedAgent {
  readonly id: AgentId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly name: string;
}

// Keeps the chats of an agent in step with the agent.
export class AgentChats {
  constructor(
    private readonly chats: ChatRepository,
    private readonly dispatch: Pick<
      DispatchChat,
      'takenUp' | 'renewedUnlessQuiet'
    >,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
    private readonly agents: Pick<
      NamedAgents,
      'exists' | 'isPaused' | 'nameOf'
    >,
    private readonly people: PersonReaderPort,
    private readonly wakeUps: WakeUpsPort,
  ) {}

  // Opens its main chat, and starts what waits there. Safe to repeat, also after the agent is gone.
  async follow(agent: OwnedAgent): Promise<void> {
    if (!(await this.agents.exists(agent.id))) {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const main = await this.chats.mainOf(agent.id);

      if (!main) {
        const opened = Chat.openMain({
          workspaceId: agent.workspaceId,
          teamId: agent.teamId,
          agent: agent.id,
          title: ChatTitle.of(agent.name),
          now: this.clock.now(),
          newId: () => this.ids.generate(),
        });

        await this.chats.add(await this.next(opened));
        return;
      }

      const taken = await this.next(main);

      if (taken !== main) {
        await this.chats.save(taken);
      }
    });
  }

  // Work can reach an agent before its main chat was opened, and then opens it. False when the agent is gone.
  async hasMain(agent: Omit<OwnedAgent, 'name'>): Promise<boolean> {
    if (await this.chats.mainOf(agent.id)) {
      return true;
    }

    const name = await this.agents.nameOf(agent.id);

    if (name === null) {
      return false;
    }

    await this.follow({ ...agent, name });

    return true;
  }

  // A paused agent says hello once it starts again. Another harness goes on from a summary, so that nobody waits for it.
  private async next(main: Chat): Promise<Chat> {
    if (await this.agents.isPaused(main)) {
      return main;
    }

    return main.wantsFollowUp
      ? this.dispatch.takenUp(main)
      : this.dispatch.renewedUnlessQuiet(main);
  }

  // Resumed, or with room for its own work again. It reads what came in meanwhile.
  async activeAgain(
    event: AgentActiveAgainIntegrationEvent | AgentRestEndedIntegrationEvent,
  ): Promise<void> {
    const agentId = AgentId.of(event.agentId);
    const main = await this.chats.mainOf(agentId);

    if (!main) {
      return;
    }

    if (main.wantsFollowUp) {
      await this.transaction.inTransaction(async () => {
        const waiting = await this.chats.mainOf(agentId);

        if (waiting?.wantsFollowUp) {
          await this.chats.save(await this.next(waiting));
        }
      });
    } else if (main.holdsNews) {
      await this.readsNews(agentId, { kind: 'main' }, `resumed:${event.at}`);
    }

    // It hears of a task where the task came from, so it can have missed something there too.
    for (const id of await this.chats.idsOwedWakeUpBy(agentId)) {
      await this.wakesIn(id, event.at);
    }
  }

  // The refusal can arrive after its agent went on. One that still may not start is refused again, and the chat waits for the next time.
  async missedWakeUp(event: ChatWakeUpMissed): Promise<void> {
    await this.wakesIn(event.chatId, event.at.toISOString());
  }

  private async wakesIn(id: ChatId, at: string): Promise<void> {
    const chat = await this.chats.find(id);
    // Also while a run is in progress: that run can fail, or end before it reads the news.
    const place = chat?.missedWakeUp ? placeOfTasksFrom(chat) : null;

    if (chat?.scope.agent && place) {
      await this.readsNews(
        chat.scope.agent,
        place,
        `resumed:${at}:${id.value}`,
      );
    }
  }

  private async readsNews(
    agentId: AgentId,
    place: WakeUpPlaceView,
    key: string,
  ): Promise<void> {
    await this.wakeUps.request({
      agentId,
      place,
      cause: {
        kind: 'resumed',
        key,
        subject: 'What came in while you could not start work',
        instruction: null,
      },
    });
  }

  // A person cancelled what the agent planned, so that it does not plan it again.
  async planCancelled(event: RoutineCancelledIntegrationEvent): Promise<void> {
    const { by, place } = event;

    if (by.kind !== 'person' || !nonEmpty(by.id)) {
      return;
    }

    const person = await this.people.find(UserId.of(by.id));

    await this.transaction.inTransaction(async () => {
      const chat =
        place.kind === 'private' && nonEmpty(place.reference)
          ? await this.chats.find(ChatId.of(place.reference))
          : await this.chats.mainOf(AgentId.of(event.agentId));

      if (chat) {
        await this.chats.save(
          chat.noted(
            ChatMessageBody.cut(
              `${person?.name ?? 'Somebody'} cancelled ${event.title}.`,
            ),
            this.clock.now(),
          ),
        );
      }
    });
  }

  // Every chat goes with its agent, private ones too.
  async letGo(agentId: AgentId): Promise<void> {
    await eachOnItsOwn(
      [
        // First, as whoever starts a thread keeps the main chat: a thread that starts now is there afterwards, and none starts later.
        () => this.letGoOfMain(agentId),
        () => this.letGoOfAll(agentId),
      ],
      (step) => step(),
      'Could not delete some chats of a deleted agent',
    );
  }

  // Its agent was deleted while somebody started it, too late for that deletion to see it.
  async letGoOfLateStart(id: ChatId): Promise<void> {
    const agent = (await this.chats.find(id))?.scope.agent;

    if (agent && !(await this.agents.exists(agent))) {
      await this.transaction.inTransaction(() => this.letGoOf(id));
    }
  }

  private async letGoOfMain(agentId: AgentId): Promise<void> {
    await this.transaction.inTransaction(async () => {
      const main = await this.chats.mainOf(agentId);

      if (main) {
        await this.letGoOf(main.id);
      }
    });
  }

  private async letGoOfAll(agentId: AgentId): Promise<void> {
    await eachOnItsOwn(
      await this.chats.idsOfAgent(agentId),
      (id) => this.transaction.inTransaction(() => this.letGoOf(id)),
      'Could not delete some chats of a deleted agent',
    );
  }

  private async letGoOf(id: ChatId): Promise<void> {
    const chat = await this.chats.find(id);

    if (!chat) {
      return;
    }

    await this.chats.remove(chat.deleted());
    this.logger.debug({ chatId: id.value }, 'Deleted a chat of an agent');
  }
}
