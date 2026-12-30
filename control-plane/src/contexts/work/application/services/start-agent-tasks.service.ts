import type { AgentsPort } from '@agents/application/ports/agents.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { AgentTasksReaderPort } from '@work/application/ports/agent-tasks-reader.port';
import { type GoalProgressPort } from '@work/application/ports/goal-progress.port';
import type { ChatToolContext } from '@work/application/ports/integration-tools.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { ChatTaskProposer } from '@work/application/services/chat-task-proposer';
import type {
  ProposalAnswer,
  ProposalRequest,
} from '@work/application/services/proposal-request';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import { InvalidToolInputError } from '@work/domain/exceptions/invalid-tool-input.error';
import { UnknownChatError } from '@work/domain/exceptions/unknown-chat.error';
import { UnknownGoalError } from '@work/domain/exceptions/unknown-goal.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { GoalRepository } from '@work/domain/repositories/goal.repository';
import {
  AgentInitiative,
  type InitiativeRefusal,
  UNTOUCHED_AT_MOST,
} from '@work/domain/services/agent-initiative';
import { goalStandingOf } from '@work/domain/services/goal-task-standing';
import { mentionedPeople } from '@work/domain/services/mentioned-people';
import { proposalPlacementWithin } from '@work/domain/services/proposal-placement-within';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { START_TASK } from '@work/domain/value-objects/built-in-tools';
import type { GoalId } from '@work/domain/value-objects/goal-id.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';

export interface StartedTask {
  readonly answer: ProposalAnswer;
  // Why it only proposed the task. Null when it started it.
  readonly onlyProposed: InitiativeRefusal | null;
}

// Starts tasks for a named agent: those people asked it for, and its own within what its team allows.
export class StartAgentTasks {
  constructor(
    private readonly chats: ChatRepository,
    private readonly agents: AgentsPort,
    private readonly lines: LineMapsPort,
    private readonly people: PersonReaderPort,
    private readonly own: AgentTasksReaderPort,
    private readonly proposer: ChatTaskProposer,
    private readonly clock: ClockPort,
    private readonly goals: Pick<GoalRepository, 'findUnchanging'>,
    private readonly progress: Pick<GoalProgressPort, 'of'>,
  ) {}

  async start(
    context: ChatToolContext,
    agentId: AgentId,
    request: ProposalRequest,
    askedBy: string | null,
    forGoal: GoalId | null = null,
  ): Promise<StartedTask> {
    const chat = await this.chats.find(context.chatId);
    const agent = await this.agents.find(agentId);

    if (!chat || !agent) {
      throw new UnknownChatError(context.chatId.value);
    }

    const speaking = SpeakingAgent.of({ id: agent.id.value, name: agent.name });

    if (chat.limit && forGoal) {
      throw new InvalidToolInputError(
        START_TASK.value,
        'starts no task for a goal in this run, which may only propose. Leave out --goal to propose it',
      );
    }

    if (chat.limit) {
      return {
        answer: await this.proposer.propose(context, request),
        onlyProposed: chat.limit,
      };
    }

    if (forGoal) {
      return {
        answer: await this.startForGoal(context, speaking, request, forGoal),
        onlyProposed: null,
      };
    }

    if (!chat.actsOnItsOwn) {
      const start = AgentStart.asked(
        speaking,
        await this.askerNamed(chat, context, askedBy),
      );

      return {
        answer: await this.proposer.propose(
          context,
          request,
          async () => (next, at) =>
            next.startedByAgent(at, start, this.clock.now()),
        ),
        onlyProposed: null,
      };
    }

    const { lineId } = proposalPlacementWithin(
      await this.lines.ofTeam(context.teamId),
      request.named,
    );
    let onlyProposed: InitiativeRefusal | null = null;
    const answer = await this.proposer.propose(context, request, async () => {
      // Keeps the main chat, so that two runs of the agent count each other's tasks.
      await this.chats.mainOf(agentId);
      onlyProposed = AgentInitiative.refusal(
        agent.taskPolicy,
        lineId,
        await this.own.ownOf(agentId, UNTOUCHED_AT_MOST),
      );

      return (next, at) =>
        onlyProposed
          ? next
          : next.startedByAgent(
              at,
              AgentStart.onItsOwn(speaking),
              this.clock.now(),
            );
    });

    return { answer, onlyProposed };
  }

  // Keeps the goal, so that a person who stops it meanwhile stops this too, and two runs of the agent count each other's tasks.
  private startForGoal(
    context: ChatToolContext,
    agent: SpeakingAgent,
    request: ProposalRequest,
    goalId: GoalId,
  ): Promise<ProposalAnswer> {
    return this.proposer.propose(context, request, async () => {
      const goal = await this.goals.findUnchanging(goalId);

      if (!goal?.agent.equals(agent.id)) {
        throw new UnknownGoalError(goalId.value);
      }

      const { lineId } = proposalPlacementWithin(
        await this.lines.ofTeam(context.teamId),
        request.named,
      );
      const start = goal.start(
        agent,
        lineId,
        goalStandingOf(await this.progress.of(goal.id)),
      );

      return (next, at) => next.startedByAgent(at, start, this.clock.now());
    });
  }

  // Only somebody whose message this run has read can have asked.
  private async askerNamed(
    chat: Chat,
    context: ChatToolContext,
    named: string | null,
  ): Promise<UserId | null> {
    if (named === null) {
      return chat.askerOf(context.runId);
    }

    const askers = chat.askersOf(context.runId);
    const people = [...(await this.people.findMany(askers)).values()];
    const asker = firstOf(
      mentionedPeople(`@${named.replace(/^@/, '')}`, people),
    );

    if (!asker) {
      throw new InvalidToolInputError(
        START_TASK.value,
        `takes for --for only somebody who wrote to you in this run: ${people.map((each) => each.name).join(', ') || 'nobody'}`,
      );
    }

    return asker;
  }
}
