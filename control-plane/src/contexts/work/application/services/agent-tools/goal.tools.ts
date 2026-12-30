import type { JsonValue } from '@shared-kernel/domain/json-value';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type {
  ChatToolDeclaration,
  ChatToolExtensionContext,
} from '@work/application/ports/chat-tool-extensions.port';
import { GoalBriefing } from '@work/application/rendering/goal-briefing';
import type {
  AgentGoals,
  GoalInput,
} from '@work/application/services/agent-goals.service';
import {
  AgentTool,
  type AgentToolContext,
  type AgentToolInputs,
  textIn,
  textInput,
} from '@work/application/services/agent-tools/agent-tool';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';

const linesIn = (text: string): readonly string[] =>
  text
    .split(',')
    .map((each) => each.trim())
    .filter((each) => each !== '');

// Refused as a budget where it is no number.
const dollarsIn = (text: string): number => Number(text.replace(/^\$/, ''));

export class ProposeGoalTool extends AgentTool {
  readonly declaration: ChatToolDeclaration = {
    tool: 'propose-goal',
    description:
      'Propose a goal that you own until it is done. Once a person approves it, you start its tasks yourself, on its lines and within its budget.',
    inputs: [
      textInput('title', 'The outcome, in a few words', { required: true }),
      textInput(
        'done-when',
        'How anybody can check that it is done, as a short Markdown list with one check on each line',
        { required: true },
      ),
      textInput('lines', 'The keys of the lines it needs, as in api,web', {
        required: true,
      }),
      textInput(
        'budget',
        'What the runs of its tasks may cost together, in whole US dollars',
        { required: true },
      ),
      textInput('plan', 'How you mean to get there, as Markdown', {
        required: true,
        stdin: true,
      }),
    ],
  };

  constructor(private readonly goals: Pick<AgentGoals, 'propose' | 'openOf'>) {
    super();
  }

  protected override async briefed(
    agentId: string,
    { teamId }: ChatToolExtensionContext,
  ): Promise<string> {
    return GoalBriefing.section(
      await this.goals.openOf(AgentId.of(agentId), TeamId.of(teamId)),
    );
  }

  protected async use(
    context: AgentToolContext,
    inputs: AgentToolInputs,
  ): Promise<JsonValue> {
    const goal = await this.goals.propose({
      agentId: AgentId.of(context.agentId),
      teamId: TeamId.of(context.teamId),
      chatId: ChatId.of(context.chatId),
      runId: RunId.of(context.runId),
      title: this.required(inputs, 'title'),
      plan: this.required(inputs, 'plan'),
      terms: {
        doneWhen: this.required(inputs, 'done-when'),
        lines: linesIn(this.required(inputs, 'lines')),
        budget: dollarsIn(this.required(inputs, 'budget')),
      },
    });

    return {
      goal: goal.id.value,
      next: 'People see it in full, and it is in the inbox of the team. So do not repeat it, and mention nobody with @ to ask for the approval. You wake up once they decided. Start nothing for it before that.',
    };
  }
}

export class GoalsTool extends AgentTool {
  readonly declaration: ChatToolDeclaration = {
    tool: 'goals',
    description:
      'See how each of your open goals stands now, with its plan, its tasks and what it spent.',
    readOnly: true,
    inputs: [],
  };

  constructor(private readonly goals: Pick<AgentGoals, 'openOf'>) {
    super();
  }

  protected async use({
    agentId,
    teamId,
  }: AgentToolContext): Promise<JsonValue> {
    return {
      goals: GoalBriefing.standing(
        await this.goals.openOf(AgentId.of(agentId), TeamId.of(teamId)),
      ),
    };
  }
}

export class ChangeGoalTool extends AgentTool {
  readonly declaration: ChatToolDeclaration = {
    tool: 'change-goal',
    description:
      'Change the plan of your goal, or ask for other terms. The plan changes at once. A person decides on what done means, the lines and the budget.',
    inputs: [
      textInput('goal', 'The id of the goal', { required: true }),
      textInput('plan', 'The whole new plan, as Markdown', { stdin: true }),
      textInput('done-when', 'What done means instead, as Markdown'),
      textInput('lines', 'All lines it needs, as in api,web'),
      textInput('budget', 'The whole new budget, in US dollars'),
    ],
  };

  constructor(private readonly goals: Pick<AgentGoals, 'change'>) {
    super();
  }

  protected async use(
    { agentId }: AgentToolContext,
    inputs: AgentToolInputs,
  ): Promise<JsonValue> {
    const doneWhen = textIn(inputs, 'done-when');
    const lines = textIn(inputs, 'lines');
    const budget = textIn(inputs, 'budget');
    const terms: Partial<GoalInput> = {
      ...(doneWhen !== null && { doneWhen }),
      ...(lines !== null && { lines: linesIn(lines) }),
      ...(budget !== null && { budget: dollarsIn(budget) }),
    };
    const goal = await this.goals.change(
      AgentId.of(agentId),
      this.required(inputs, 'goal'),
      { plan: textIn(inputs, 'plan'), terms },
    );

    return {
      goal: goal.id.value,
      next: goal.wantedTerms
        ? 'A person decides on the new terms. Go on within the old ones until then.'
        : 'Go on.',
    };
  }
}

export class FinishGoalTool extends AgentTool {
  readonly declaration: ChatToolDeclaration = {
    tool: 'finish-goal',
    description:
      'Say that your goal is achieved, once you checked each part of what done means. It must have no open tasks.',
    inputs: [
      textInput('goal', 'The id of the goal', { required: true }),
      textInput(
        'report',
        'For each part of what done means, how you checked it, as Markdown',
        { required: true, stdin: true },
      ),
    ],
  };

  constructor(private readonly goals: Pick<AgentGoals, 'achieve'>) {
    super();
  }

  protected async use(
    { agentId }: AgentToolContext,
    inputs: AgentToolInputs,
  ): Promise<JsonValue> {
    const goal = this.required(inputs, 'goal');

    await this.goals.achieve(
      AgentId.of(agentId),
      goal,
      this.required(inputs, 'report'),
    );

    return {
      goal,
      next: 'Say here in one sentence that it is done. People read the report on the goal.',
    };
  }
}
