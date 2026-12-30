import type {
  AgentsPort,
  CeilingHold,
} from '@agents/application/ports/agents.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { AgentRestBeganIntegrationEvent } from '@shared-kernel/application/integration-events/agent-rest-began.integration-event';
import type { CeilingReachedIntegrationEvent } from '@shared-kernel/application/integration-events/ceiling-reached.integration-event';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { NoticesPort } from '@work/application/ports/notices.port';
import { AgentNotices } from '@work/application/rendering/agent-notices';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatMessage } from '@work/domain/entities/chat-message.entity';
import type { ChatDeleted } from '@work/domain/events/chat-deleted.event';
import type { ChatMessageSent } from '@work/domain/events/chat-message-sent.event';
import type { GoalChanged } from '@work/domain/events/goal-changed.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { GoalRepository } from '@work/domain/repositories/goal.repository';
import { mentionedPeople } from '@work/domain/services/mentioned-people';
import { AgentQuestion } from '@work/domain/value-objects/agent-question';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import type { MessagePosition } from '@work/domain/value-objects/message-position.vo';

const NAME_AGENT = 'name-agent';

const addresseeOf = (chat: Chat, message: ChatMessage): UserId | null =>
  message.approval?.askedOf ??
  (message.runId ? chat.askerOf(message.runId) : null);

const ceilingOf = (agentId: string): string => `agent-ceiling:${agentId}`;

const restOf = (agentId: string): string => `agent-rest:${agentId}`;

interface AgentOfTeam {
  readonly workspaceId: string;
  readonly teamId: string;
  readonly agentId: string;
}

interface NoLonger extends Pick<AgentOfTeam, 'teamId' | 'agentId'> {
  readonly at: string;
}

const pageOf = ({ id, scope }: Chat, agentId: AgentId): string => {
  const page = `agents/${agentId.value}`;

  switch (scope.kind) {
    case 'main':
      return page;
    case 'thread':
      return `${page}?thread=${id.value}`;
    case 'private':
      return `${page}/chats/${id.value}`;
  }
};

// What an agent puts in the inbox of its people. In a private chat, the chat is there itself.
export class AgentInbox {
  constructor(
    private readonly chats: ChatRepository,
    private readonly agents: AgentsPort,
    private readonly notices: NoticesPort,
    private readonly teams: TeamDirectoryPort,
    private readonly people: PersonReaderPort,
    private readonly clock: ClockPort,
    private readonly goals: Pick<GoalRepository, 'find'>,
  ) {}

  async said(chat: Chat, words: string, at: Date): Promise<void> {
    const agent = await this.agentIn(chat);

    if (!agent) {
      return;
    }

    const members = (await this.teams.find(chat.teamId))?.members ?? [];
    const people = [...(await this.people.findMany(members)).values()];

    for (const addressee of mentionedPeople(words, people)) {
      await this.notices.create({
        workspaceId: chat.workspaceId,
        teamId: chat.teamId,
        addressee,
        form: 'asked',
        subject: AgentQuestion.in(chat.id),
        link: pageOf(chat, agent.id),
        linkLabel: AgentNotices.reply,
        externalLink: null,
        headline: AgentNotices.asks(agent.name, 'person'),
        points: [words],
        autoResolve: false,
        cameBackAt: at,
      });
    }
  }

  // Who replies in the chat has answered it.
  async answered(event: ChatMessageSent): Promise<void> {
    const chat = await this.chats.find(event.chatId);
    const sent = chat?.messagesAt([event.position])[0];

    if (chat?.scope.agent && chat.scope.isShared && sent) {
      await this.notices.resolve({
        teamId: chat.teamId,
        addressee: event.by,
        form: 'asked',
        subject: AgentQuestion.in(chat.id),
        endedAt: sent.at,
      });
    }
  }

  // Also one that is open again, because it could not become a task or a person brought it back.
  async proposed(chatId: ChatId, position: MessagePosition): Promise<void> {
    const chat = await this.chats.find(chatId);
    const agent = chat && (await this.agentIn(chat));
    const proposal = chat?.messagesAt([position])[0];

    if (!chat || !agent || !proposal?.proposal?.isOpen) {
      return;
    }

    const addressee = addresseeOf(chat, proposal);

    await this.notices.create({
      workspaceId: chat.workspaceId,
      teamId: chat.teamId,
      addressee,
      form: 'asked',
      subject: AgentQuestion.toDecide(chat.id, position),
      link: pageOf(chat, agent.id),
      linkLabel: AgentNotices.openChat,
      externalLink: null,
      headline: AgentNotices.asks(agent.name, addressee ? 'person' : 'team'),
      points: [proposal.proposal.title.value],
      autoResolve: false,
      cameBackAt: this.clock.now(),
    });
  }

  // A call that acts with the access of one person waits for them. Any other waits for who asked for the work.
  async asksApproval(chatId: ChatId, position: MessagePosition): Promise<void> {
    const chat = await this.chats.find(chatId);
    const agent = chat && (await this.agentIn(chat));
    const asked = chat?.messagesAt([position])[0];

    if (!chat || !agent || !asked?.approval?.open) {
      return;
    }

    const addressee = addresseeOf(chat, asked);

    await this.notices.create({
      workspaceId: chat.workspaceId,
      teamId: chat.teamId,
      addressee,
      form: 'asked',
      subject: AgentQuestion.toDecide(chat.id, position),
      link: pageOf(chat, agent.id),
      linkLabel: AgentNotices.openChat,
      externalLink: null,
      headline: AgentNotices.asks(agent.name, addressee ? 'person' : 'team'),
      points: [AgentNotices.approve(asked.approval.subject.name)],
      autoResolve: false,
      cameBackAt: this.clock.now(),
    });
  }

  async decided(
    chatId: ChatId,
    positions: readonly MessagePosition[],
  ): Promise<void> {
    const chat = await this.chats.find(chatId);

    if (!chat?.scope.agent || !chat.scope.isShared) {
      return;
    }

    const subjects = new Set(
      positions.map((each) => AgentQuestion.toDecide(chat.id, each)),
    );

    // Whom it was for can no longer be told from the chat: others may have written since.
    await this.notices.resolveEach({
      teamId: chat.teamId,
      form: 'asked',
      over: (subject) => subjects.has(subject),
    });
  }

  async goalChanged({ goalId }: Pick<GoalChanged, 'goalId'>): Promise<void> {
    const goal = await this.goals.find(goalId);

    if (!goal) {
      return;
    }

    const subject = AgentQuestion.onGoal(goal.chatId, goal.id);
    const agent = await this.agents.find(goal.agent);

    if (!goal.awaitsDecision || !agent) {
      await this.notices.resolveEach({
        teamId: goal.teamId,
        form: 'asked',
        over: (each) => each === subject,
      });

      return;
    }

    await this.notices.create({
      workspaceId: goal.workspaceId,
      teamId: goal.teamId,
      addressee: null,
      form: 'asked',
      subject,
      link: `agents/${agent.id.value}?goal=${goal.id.value}`,
      linkLabel: AgentNotices.openGoal,
      externalLink: null,
      headline: AgentNotices.asks(agent.name, 'team'),
      points: [
        goal.isActive
          ? AgentNotices.changeGoal(goal.title.value)
          : AgentNotices.approveGoal(goal.title.value),
      ],
      autoResolve: false,
      cameBackAt: this.clock.now(),
    });
  }

  chatGone({ chatId, teamId }: ChatDeleted): Promise<void> {
    return this.notices.resolveEach({
      teamId,
      form: 'asked',
      over: (subject) => AgentQuestion.chatOf(subject) === chatId.value,
    });
  }

  reachedCeiling(event: CeilingReachedIntegrationEvent): Promise<void> {
    return this.advise(
      event,
      'at-ceiling',
      ceilingOf(event.agentId),
      AgentNotices.atCeiling(event),
      this.clock.now(),
    );
  }

  belowCeiling(event: NoLonger): Promise<void> {
    return this.settled(event, ceilingOf(event.agentId));
  }

  restsNearCeiling(event: AgentRestBeganIntegrationEvent): Promise<void> {
    return this.advise(
      event,
      'near-ceiling',
      restOf(event.agentId),
      AgentNotices.nearCeiling(event),
      new Date(event.at),
    );
  }

  // Also once it reached its ceiling, which has a notice of its own.
  restsNoMore(event: NoLonger): Promise<void> {
    return this.settled(event, restOf(event.agentId));
  }

  // The news that it is over can come before this one. Then nothing would take the notice away.
  private async advise(
    { workspaceId, teamId, agentId }: AgentOfTeam,
    hold: CeilingHold,
    subject: string,
    words: ReturnType<typeof AgentNotices.atCeiling>,
    cameBackAt: Date,
  ): Promise<void> {
    if ((await this.agents.ceilingHoldOf(AgentId.of(agentId))) !== hold) {
      return;
    }

    await this.notices.create({
      workspaceId: WorkspaceId.of(workspaceId),
      teamId: TeamId.of(teamId),
      addressee: null,
      form: 'advice',
      subject,
      link: `agents/${agentId}/settings`,
      linkLabel: AgentNotices.openSettings,
      externalLink: null,
      headline: words.headline,
      points: words.points,
      autoResolve: false,
      cameBackAt,
    });
  }

  private settled({ teamId, at }: NoLonger, subject: string): Promise<void> {
    return this.notices.resolve({
      teamId: TeamId.of(teamId),
      form: 'advice',
      subject,
      endedAt: new Date(at),
    });
  }

  // A team hears once that it can have an agent. What its people dismiss stays away.
  async offerNaming(workspaceId: WorkspaceId, teamId: TeamId): Promise<void> {
    if (await this.agents.oldestOfTeam(teamId)) {
      return;
    }

    await this.notices.create({
      workspaceId,
      teamId,
      addressee: null,
      form: 'name-agent',
      subject: NAME_AGENT,
      link: 'agents',
      linkLabel: AgentNotices.nameAgent.label,
      externalLink: null,
      headline: AgentNotices.nameAgent.headline,
      points: AgentNotices.nameAgent.points,
      autoResolve: false,
      cameBackAt: null,
    });
  }

  named(teamId: TeamId): Promise<void> {
    return this.notices.resolve({
      teamId,
      form: 'name-agent',
      subject: NAME_AGENT,
      endedAt: null,
    });
  }

  private agentIn(chat: Chat) {
    return chat.scope.agent && chat.scope.isShared
      ? this.agents.find(chat.scope.agent)
      : Promise.resolve(null);
  }
}
