import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import {
  type GoalProgress,
  type GoalProgressPort,
} from '@work/application/ports/goal-progress.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { Goal } from '@work/domain/aggregates/goal.aggregate';
import { InvalidGoalError } from '@work/domain/exceptions/invalid-goal.error';
import { UnknownChatError } from '@work/domain/exceptions/unknown-chat.error';
import { UnknownGoalError } from '@work/domain/exceptions/unknown-goal.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { GoalRepository } from '@work/domain/repositories/goal.repository';
import { goalStandingOf } from '@work/domain/services/goal-task-standing';
import type { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { GoalBudget } from '@work/domain/value-objects/goal-budget.vo';
import { GoalId } from '@work/domain/value-objects/goal-id.vo';
import { GoalTerms } from '@work/domain/value-objects/goal-terms.vo';
import { GoalText } from '@work/domain/value-objects/goal-text.vo';
import { GoalTitle } from '@work/domain/value-objects/goal-title.vo';

export interface GoalInput {
  readonly doneWhen: string;
  // By their keys.
  readonly lines: readonly string[];
  readonly budget: number;
}

export interface OpenGoal {
  readonly goal: Goal;
  readonly progress: GoalProgress;
  // The keys of the lines that its terms name. One that is gone is left out.
  readonly lines: readonly string[];
}

// What a named agent does with its goals.
export class AgentGoals {
  constructor(
    private readonly goals: GoalRepository,
    private readonly progress: GoalProgressPort,
    private readonly chats: Pick<ChatRepository, 'findUnchanging'>,
    private readonly lines: Pick<LineMapsPort, 'ofTeam'>,
    private readonly transaction: TransactionPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
  ) {}

  async propose(input: {
    readonly agentId: AgentId;
    readonly teamId: TeamId;
    readonly chatId: ChatId;
    readonly runId: RunId;
    readonly title: string;
    readonly plan: string;
    readonly terms: GoalInput;
  }): Promise<Goal> {
    // Keeps the chat, so that no goal is left behind when its agent is deleted meanwhile.
    return this.transaction.inTransaction(async () => {
      const chat = await this.chats.findUnchanging(input.chatId);

      if (!chat) {
        throw new UnknownChatError(input.chatId.value);
      }

      // The whole team pays for it and sees its tasks.
      if (!chat.scope.isShared || !chat.scope.staysInTeam) {
        throw new InvalidGoalError('can only be proposed in the team chat');
      }

      const goal = Goal.propose({
        id: GoalId.of(this.ids.generate()),
        workspaceId: chat.workspaceId,
        teamId: input.teamId,
        agent: input.agentId,
        chatId: chat.id,
        proposedBy: input.runId,
        title: GoalTitle.of(input.title),
        terms: await this.termsOf(input.teamId, input.terms),
        plan: GoalText.of('a plan', input.plan),
        at: this.clock.now(),
      });

      await this.goals.add(goal);

      return goal;
    });
  }

  async change(
    agentId: AgentId,
    goalId: string,
    wanted: {
      readonly plan: string | null;
      readonly terms: Partial<GoalInput>;
    },
  ): Promise<Goal> {
    return this.transaction.inTransaction(async () => {
      const goal = await this.own(agentId, goalId);
      const at = this.clock.now();
      const planned =
        wanted.plan === null
          ? goal
          : goal.replan(GoalText.of('a plan', wanted.plan), at);
      const changed = planned.askFor(
        await this.termsFrom(goal, wanted.terms),
        at,
      );

      if (changed !== goal) {
        await this.goals.save(changed);
      }

      return changed;
    });
  }

  async achieve(
    agentId: AgentId,
    goalId: string,
    report: string,
  ): Promise<void> {
    await this.transaction.inTransaction(async () => {
      const goal = await this.own(agentId, goalId);
      const standing = goalStandingOf(await this.progress.of(goal.id));

      await this.goals.save(
        goal.achieve(
          GoalText.of('a report', report),
          standing,
          this.clock.now(),
        ),
      );
    });
  }

  async openOf(agentId: AgentId, teamId: TeamId): Promise<readonly OpenGoal[]> {
    const goals = await this.goals.openOf(agentId);

    if (goals.length === 0) {
      return [];
    }

    const lines = await this.lines.ofTeam(teamId);

    return Promise.all(
      goals.map(async (goal) => ({
        goal,
        progress: await this.progress.of(goal.id),
        lines: lines
          .filter((each) => goal.terms.covers(each.id))
          .map((each) => each.key.value),
      })),
    );
  }

  // Another agent's goal is as unknown to it as one that does not exist.
  private async own(agentId: AgentId, goalId: string): Promise<Goal> {
    const goal = await this.goals.findUnchanging(GoalId.of(goalId));

    if (!goal?.agent.equals(agentId)) {
      throw new UnknownGoalError(goalId);
    }

    return goal;
  }

  // What the agent leaves out stays as it last asked for it.
  private async termsFrom(
    goal: Goal,
    part: Partial<GoalInput>,
  ): Promise<GoalTerms> {
    const now = goal.wantedTerms ?? goal.terms;

    return GoalTerms.of({
      doneWhen:
        part.doneWhen === undefined
          ? now.doneWhen
          : GoalText.of('what done means', part.doneWhen),
      lines:
        part.lines === undefined
          ? now.lines
          : await this.linesNamed(goal.teamId, part.lines),
      budget:
        part.budget === undefined ? now.budget : GoalBudget.of(part.budget),
    });
  }

  private async termsOf(teamId: TeamId, input: GoalInput): Promise<GoalTerms> {
    return GoalTerms.of({
      doneWhen: GoalText.of('what done means', input.doneWhen),
      lines: await this.linesNamed(teamId, input.lines),
      budget: GoalBudget.of(input.budget),
    });
  }

  private async linesNamed(
    teamId: TeamId,
    keys: readonly string[],
  ): Promise<readonly LineId[]> {
    const lines = await this.lines.ofTeam(teamId);

    return keys.map((key) => {
      const line = lines.find((each) => each.key.value === key);

      if (!line) {
        throw new InvalidGoalError(
          `names the unknown line "${key}". The lines are: ${lines.map((each) => each.key.value).join(', ') || 'none'}`,
        );
      }

      return line.id;
    });
  }
}
