import type { AgentSpendingPort } from '@agents/application/ports/agent-spending.port';
import type {
  StartedWakeUp,
  WakeUpsPort,
} from '@agents/application/ports/wake-ups.port';
import type { RunsPort } from '@runs/application/ports/runs.port';
import type { WakeUpAdmittedIntegrationEvent } from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';
import {
  WAKE_UP_CANCELLED,
  type WakeUpCancelledIntegrationEvent,
} from '@shared-kernel/application/integration-events/wake-up-cancelled.integration-event';
import type { WakeUpLapsedIntegrationEvent } from '@shared-kernel/application/integration-events/wake-up-lapsed.integration-event';
import type { WakeUpRefusedIntegrationEvent } from '@shared-kernel/application/integration-events/wake-up-refused.integration-event';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { WithPeople } from '@work/application/rendering/with-people';
import type { AgentChats } from '@work/application/services/agent-chats.service';
import type { ChatDispatching } from '@work/application/services/dispatch-chat.service';
import type { MainChatStandIns } from '@work/application/services/main-chat-stand-ins.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import {
  ChatWakeUp,
  type WakeUpTrust,
} from '@work/domain/value-objects/chat-wake-up.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';

// What an agent reads later when it could not start for it.
const NEWS: ReadonlySet<string> = new Set(['task-ended', 'resumed']);

interface Opening {
  readonly trust: WakeUpTrust;
  readonly onlyAnswers: boolean;
}

// Gives each wake-up of an agent a run in the chat it belongs to, and tells the agent how it went.
export class AgentWakeUps {
  constructor(
    private readonly chats: ChatRepository,
    private readonly dispatch: ChatDispatching,
    private readonly wakeUps: WakeUpsPort,
    private readonly spending: AgentSpendingPort,
    private readonly runs: RunsPort,
    private readonly standIns: Pick<MainChatStandIns, 'holderOf'>,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly mains: Pick<AgentChats, 'hasMain'>,
    private readonly tasks: Pick<TaskRepository, 'find'>,
  ) {}

  async onAdmitted(event: WakeUpAdmittedIntegrationEvent): Promise<void> {
    const woken = await this.transaction.inTransaction(async () => {
      const known = await this.placeOf(event);
      const chat = known ?? this.threadFor(event);

      if (!chat || !(await this.hasWhatItStandsInFor(chat, event))) {
        return false;
      }

      const opening = known
        ? { trust: event.trust, onlyAnswers: false }
        : await this.openingOf(chat, event.trust);

      if (!opening) {
        return false;
      }

      const waking = chat.woken(
        ChatWakeUp.of({
          reference: event.wakeUpId,
          ...opening,
          causes: event.causes,
        }),
        this.clock.now(),
      );

      if (waking !== chat) {
        await this.stored(
          waking.wantsFollowUp ? await this.dispatch.takenUp(waking) : waking,
          known === null,
        );
      }

      return true;
    });

    if (!woken) {
      await this.wakeUps.cancel(event.wakeUpId);
    }
  }

  // Before the run is enqueued, so that the agent knows its cost and its end by the run. False when the wake-up is
  // over, so its run must not start.
  async starting(chat: Chat, runId: RunId): Promise<boolean> {
    const wakeUp = chat.wakeUpOf(runId);

    if (
      wakeUp &&
      (await this.wakeUps.start(wakeUp.reference, runId)) === 'over'
    ) {
      return false;
    }

    if (chat.purpose === 'summarizing' && chat.scope.agent) {
      await this.spending.charge({ agentId: chat.scope.agent, runId });
    }

    return true;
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

  // It waited too long, or its place is gone. Without this it would wait in the chat for a run that never starts.
  async over(
    event: WakeUpLapsedIntegrationEvent | WakeUpCancelledIntegrationEvent,
  ): Promise<void> {
    await this.transaction.inTransaction(async () => {
      const chat = await this.placeOf(event);
      const now = this.clock.now();
      const left =
        event.kind === WAKE_UP_CANCELLED && event.because === 'took-too-long'
          ? chat?.tookTooLong(
              event.wakeUpId,
              WithPeople.told(event.causes),
              now,
            )
          : chat?.wakeUpOver(event.wakeUpId, now);

      if (left && left !== chat) {
        await this.chats.save(left.resolvedOnceItsQuestionIsOver(now));
      }
    });
  }

  // The end of its run can reach the chat before the news that the wake-up took too long. Whoever hears of the end asks here
  // first, so that the chat knows why, whichever comes first.
  async toldOfLate(chat: Chat, runId: RunId): Promise<Chat> {
    const wakeUp = chat.wakeUpOf(runId);

    return wakeUp?.answersAQuestion &&
      !wakeUp.tookTooLong &&
      (await this.wakeUps.tookTooLong(wakeUp.reference))
      ? chat.tookTooLong(
          wakeUp.reference,
          WithPeople.told(wakeUp.causes),
          this.clock.now(),
        )
      : chat;
  }

  // The agent stopped before its turn came. A question goes to people, and a look back or a routine is over: only news waits.
  async refused(event: WakeUpRefusedIntegrationEvent): Promise<void> {
    if (!event.causes.some(({ kind }) => NEWS.has(kind))) {
      return;
    }

    await this.transaction.inTransaction(async () => {
      const chat = await this.placeOf(event);
      const now = this.clock.now();
      // The chat has the ending of a task already. Other news of it stands only in its cause.
      const owed = event.causes
        .filter(({ kind }) => kind === 'task-ended')
        .reduce(
          (told, { instruction }) =>
            nonEmpty(instruction)
              ? told?.missedNews(ChatMessageBody.of(instruction), now)
              : told,
          chat ?? undefined,
        )
        ?.missWakeUp(now);

      if (owed && owed !== chat) {
        await this.chats.save(owed);
      }
    });
  }

  // Whose wake-up a run was, what for, whether it failed or took too long, and whether it could answer at all. Null where
  // no wake-up started it, or the wake-up was over before. What for is asked of Agents: the chat still names a question
  // that was closed since, and the agent can have that again with another wake-up.
  async wakeUpOf(
    chatId: ChatId,
    runId: RunId,
  ): Promise<{
    readonly agent: AgentId;
    readonly causes: StartedWakeUp['causes'];
    readonly failed: boolean;
    readonly tookTooLong: boolean;
    readonly mayNotAnswer: boolean;
  } | null> {
    const chat = await this.chats.find(chatId);
    const wakeUp = chat?.wakeUpOf(runId);
    const causes =
      wakeUp && (await this.wakeUps.causesFor(wakeUp.reference, runId));

    return chat?.scope.agent && wakeUp && causes
      ? {
          agent: chat.scope.agent,
          causes,
          failed: chat.hasFailed(runId),
          tookTooLong: wakeUp.tookTooLong,
          mayNotAnswer: chat.keptFromAnswering(runId),
        }
      : null;
  }

  // A person does not wait behind a run that nobody asked for. One that a runner works on takes the message instead. One
  // that waits in the queue is cancelled, also when it had begun before, as after a runner that was lost: its wake-up gets
  // another run after the person's, and the agent is charged for both. The chat hears of the cancelled run like of any
  // other that ended, and turns to the person then.
  async letPersonGoFirst(chatId: ChatId): Promise<void> {
    const chat = await this.chats.find(chatId);

    if (chat?.currentRunId && chat.delaysAPerson) {
      await this.runs.cancelIfQueued(
        chat.currentRunId,
        'A person wrote, and goes first.',
      );
    }
  }

  // A question's thread stands in for the main chat, so its run may do by itself what the main chat may do. Otherwise text
  // from outside that the agent read there could reach all its tools here, through a task that it proposed. For a task that
  // such text led to it may only answer, and where both hold, the main chat's stricter limit does. This is decided once,
  // when the thread opens. Null when the agent does not look after the task any more, so it has nothing to do there.
  private async openingOf(
    chat: Chat,
    trust: WakeUpTrust,
  ): Promise<Opening | null> {
    const { agent, question } = chat.scope;

    if (!question) {
      return { trust, onlyAnswers: false };
    }

    const task = await this.tasks.find(question.task);

    if (!task?.follower || !agent?.equals(task.follower.id)) {
      return null;
    }

    const main = await this.chats.find(await this.standIns.holderOf(chat));

    if (main?.hasReadTextFromOutside) {
      return { trust: 'external', onlyAnswers: false };
    }

    return task.followerOnlyAnswers
      ? { trust: 'external', onlyAnswers: true }
      : { trust, onlyAnswers: false };
  }

  // A question's thread takes its limit from the main chat and shares its branches, and only the main chat hears of its
  // tasks. So an agent without one gets it first. An agent that is gone gets no thread.
  private async hasWhatItStandsInFor(
    { scope, teamId }: Chat,
    { workspaceId }: WakeUpAdmittedIntegrationEvent,
  ): Promise<boolean> {
    return (
      !scope.standsInForMain ||
      !scope.agent ||
      this.mains.hasMain({
        id: scope.agent,
        workspaceId: WorkspaceId.of(workspaceId),
        teamId,
      })
    );
  }

  private stored(chat: Chat, isNew: boolean): Promise<void> {
    return isNew ? this.chats.add(chat) : this.chats.save(chat);
  }

  // A thread for something outside or for a question is named by its wake-up, so that hearing of it again finds the same one.
  private async placeOf({
    agentId,
    wakeUpId,
    place,
  }: Pick<
    WakeUpAdmittedIntegrationEvent,
    'agentId' | 'wakeUpId' | 'place'
  >): Promise<Chat | null> {
    switch (place.kind) {
      case 'main':
        return this.chats.mainOf(AgentId.of(agentId));
      case 'outside':
      case 'question':
        return this.chats.find(ChatId.of(wakeUpId));
      case 'thread':
      case 'private':
        return nonEmpty(place.reference)
          ? this.chats.find(ChatId.of(place.reference))
          : null;
    }
  }

  // Null where a wake-up opens none: its chat is gone, or nobody can tell which question it is for.
  private threadFor(event: WakeUpAdmittedIntegrationEvent): Chat | null {
    const { kind, reference } = event.place;
    const question =
      kind === 'question' && nonEmpty(reference)
        ? TaskQuestion.parsed(reference)
        : null;

    if (kind !== 'outside' && !question) {
      return null;
    }

    return Chat.openThread({
      id: ChatId.of(event.wakeUpId),
      workspaceId: WorkspaceId.of(event.workspaceId),
      teamId: TeamId.of(event.teamId),
      agent: AgentId.of(event.agentId),
      question,
      title: ChatTitle.openedWith(
        event.causes[0]?.subject ?? 'Something happened',
      ),
      now: this.clock.now(),
    });
  }
}
