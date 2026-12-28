import type {
  AgentsPort,
  TeamAgent,
} from '@agents/application/ports/agents.port';
import type { RunJournalReadingsPort } from '@runs/application/ports/run-journal-readings.port';
import type { RunEndedIntegrationEvent } from '@shared-kernel/application/integration-events/run-ended.integration-event';
import type { BindableChatEvent } from '@work/application/contracts/bindable-chat-events.contract';
import type { ListedProposal } from '@work/application/contracts/listed-proposal.contract';
import type { ChannelNoticesPort } from '@work/application/ports/channel-notices.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import { ChannelReplies } from '@work/application/rendering/channel-replies';
import { TaskEndings } from '@work/application/rendering/task-endings';
import {
  RunEndedFacts,
  type RunEndingReactions,
} from '@work/application/services/run-ending-reactions';
import { WorkRequesters } from '@work/application/services/work-requesters';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRunAssigned } from '@work/domain/events/chat-run-assigned.event';
import type { ChatRunEnded } from '@work/domain/events/chat-run-ended.event';
import type { ChatRunNotStarted } from '@work/domain/events/chat-run-not-started.event';
import type { ChatStarted } from '@work/domain/events/chat-started.event';
import type { ProposalDismissed } from '@work/domain/events/proposal-dismissed.event';
import type { TaskEndingReported } from '@work/domain/events/task-ending-reported.event';
import type { TaskOpened } from '@work/domain/events/task-opened.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { NumberedProposal } from '@work/domain/services/proposal-list';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { DispatchEndedBy } from '@work/domain/value-objects/dispatch-ending.vo';
import { GITHUB_THREAD_MARK_KIND } from '@work/domain/value-objects/mark.vo';

export class NotifyChannel implements RunEndingReactions {
  constructor(
    private readonly chats: ChatRepository,
    private readonly lines: LineMapsPort,
    private readonly notices: ChannelNoticesPort,
    private readonly journals: RunJournalReaderPort,
    private readonly readings: RunJournalReadingsPort,
    private readonly agents: AgentsPort,
  ) {}

  async onChatStarted(event: ChatStarted): Promise<void> {
    const chat = await this.fromChannel(event.chatId);

    if (chat) {
      await this.post(chat, 'chat.started', '');
    }
  }

  async onChatRunAssigned(event: ChatRunAssigned): Promise<void> {
    const chat = await this.fromChannel(event.chatId);

    // A late delivery says nothing of a run that is over. Two instances that post at the same moment can still do so in either order.
    if (chat?.hasCurrentRun(event.runId)) {
      await this.post(chat, 'chat.run-assigned', '');
    }
  }

  async onChatRunEnded(event: ChatRunEnded | ChatRunNotStarted): Promise<void> {
    const chat = await this.fromChannel(event.chatId);

    // The run that follows has its own notice, and the two can arrive in any order.
    if (chat && !chat.running) {
      await this.post(chat, 'chat.run-ended', '');
    }
  }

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
    const chat = await this.fromChannel(WorkRequesters.chatOf(event.requester));

    if (!chat) {
      return;
    }

    const proposals = await this.listed(chat.openProposals);
    const lastWords =
      event.reported && !event.report
        ? this.readings.lastWordsIn(
            await this.journals.attemptsOfRun(RunEndedFacts.runId(event)),
            null,
          )
        : null;
    const body = ChannelReplies.answered(
      (lastWords?.trim() ?? '') || null,
      proposals,
      await this.mentionIn(chat),
    );

    if (body) {
      await this.post(chat, 'chat.replied', body, null, proposals);
    }
  }

  private async exhausted(event: RunEndedIntegrationEvent): Promise<void> {
    const chat = await this.fromChannel(WorkRequesters.chatOf(event.requester));

    if (chat) {
      await this.post(chat, 'chat.replied', ChannelReplies.failed);
    }
  }

  async onRunNotStarted(event: ChatRunNotStarted): Promise<void> {
    const chat = await this.fromChannel(event.chatId);

    if (chat) {
      await this.post(chat, 'chat.replied', ChannelReplies.failed);
    }
  }

  async onTaskOpened(event: TaskOpened): Promise<void> {
    const origin = event.proposedIn;

    if (origin?.kind !== 'chat') {
      return;
    }

    const chat = await this.fromChannel(origin.chatId);

    if (!chat) {
      return;
    }

    const proposal = chat.proposalAt(origin.position);

    await this.post(
      chat,
      'chat.replied',
      ChannelReplies.created(proposal.title.value),
      event.taskId.value,
    );
  }

  async onTaskEnding(event: TaskEndingReported): Promise<void> {
    const chat = await this.fromChannel(event.chatId);

    if (chat) {
      await this.post(
        chat,
        'chat.replied',
        TaskEndings.posted(event.ending),
        event.taskId.value,
      );
    }
  }

  async onProposalDismissed(event: ProposalDismissed): Promise<void> {
    const chat = await this.fromChannel(event.chatId);

    if (chat) {
      await this.post(
        chat,
        'chat.replied',
        ChannelReplies.dismissed(chat.proposalAt(event.position).title.value),
      );
    }
  }

  private async agentIn(chat: Chat): Promise<TeamAgent | null> {
    return chat.scope.agent ? this.agents.find(chat.scope.agent) : null;
  }

  // On GitHub only a comment that mentions Spotlight reaches the agent.
  private async mentionIn(chat: Chat): Promise<string> {
    const agent = chat.marks.some(
      (each) => each.mark.kind === GITHUB_THREAD_MARK_KIND,
    )
      ? await this.agentIn(chat)
      : null;

    return agent ? `@spotlight ask ${agent.name} ` : '';
  }

  private async fromChannel(chatId: ChatId | null): Promise<Chat | null> {
    const chat = chatId ? await this.chats.find(chatId) : null;

    return chat?.fromChannel ? chat : null;
  }

  private async listed(
    open: readonly NumberedProposal[],
  ): Promise<readonly ListedProposal[]> {
    const listed: ListedProposal[] = [];

    for (const { number, proposal } of open) {
      const line = await this.lines.find(proposal.placement.lineId);
      const station = line?.stationAt(proposal.placement.stationId);

      listed.push({
        number,
        title: proposal.title.value,
        line: line?.name.value ?? null,
        station: station?.name.value ?? null,
      });
    }

    return listed;
  }

  private async post(
    chat: Chat,
    event: BindableChatEvent,
    body: string,
    taskId: string | null = null,
    proposals: readonly ListedProposal[] = [],
  ): Promise<void> {
    const agent = await this.agentIn(chat);

    await this.notices.notify(
      {
        workspaceId: chat.workspaceId.value,
        teamId: chat.channelTeam.value,
        marks: chat.marks.map((each) => ({
          kind: each.mark.kind,
          value: each.mark.value,
        })),
        body,
        proposals,
        chatId: chat.id.value,
        taskId,
        agent: agent && { id: agent.id.value, name: agent.name },
      },
      event,
    );
  }
}
