import type { JsonValue } from '@shared-kernel/domain/json-value';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ChatToolDeclaration } from '@work/application/ports/chat-tool-extensions.port';
import {
  AgentTool,
  type AgentToolContext,
  type AgentToolInputs,
  textIn,
  textInput,
} from '@work/application/services/agent-tools/agent-tool';
import { ProposalRequests } from '@work/application/services/proposal-request';
import type { StartAgentTasks } from '@work/application/services/start-agent-tasks.service';
import type { InitiativeRefusal } from '@work/domain/services/agent-initiative';
import { START_TASK } from '@work/domain/value-objects/built-in-tools';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { GoalId } from '@work/domain/value-objects/goal-id.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';

const BECAUSE: Readonly<Record<InitiativeRefusal, string>> = {
  'woken-from-outside':
    'This run follows text from outside your team, so you can only propose tasks.',
  'only-answers':
    'Text from outside your team led you to propose this task, so you can only propose more.',
  'only-looks-back':
    'You looked back at completed tasks by yourself, so a person decides on each task.',
  'only-proposes':
    'Your team lets you only propose tasks that nobody asked for.',
  'other-line':
    'Your team does not let you start tasks on that line on your own.',
  'enough-open': 'You have as many open tasks of your own as your team allows.',
  'nobody-responds':
    'Nobody has responded to your last ten tasks, so ask before you start more.',
};

export class StartTaskTool extends AgentTool {
  readonly declaration: ChatToolDeclaration = {
    tool: START_TASK.value,
    description:
      'Start a task on one of your team’s lines. Do it when somebody asks for work that belongs on a line, or on your own within what your team allows. What you may not start becomes a proposal.',
    inputs: [
      textInput('line', 'The line it belongs on, by its key', {
        required: true,
      }),
      textInput(
        'station',
        'The station on that line to start it at, by its key',
        {
          required: true,
        },
      ),
      textInput('title', 'What the task is, in a line', { required: true }),
      textInput(
        'description',
        'What whoever works it needs to know, as Markdown',
        {
          stdin: true,
        },
      ),
      textInput(
        'base',
        'The branch the task starts from, as in release/1.x. Leave it out for the default branch',
      ),
      textInput(
        'for',
        'Who asked for it, by name, when several people wrote to you. They get its questions',
      ),
      textInput(
        'goal',
        'The id of the goal it is for. A person approved the goal, so nobody has to ask for the task',
      ),
      {
        name: 'blocked-by',
        schema: { type: 'array', items: { type: 'string' } },
        description:
          'What it waits for: the number that Spotlight gave an earlier task in this conversation, or the id of an open task. It then starts by itself',
        required: false,
        stdin: false,
      },
    ],
  };

  constructor(private readonly tasks: Pick<StartAgentTasks, 'start'>) {
    super();
  }

  protected async use(
    context: AgentToolContext,
    inputs: AgentToolInputs,
  ): Promise<JsonValue> {
    const request = ProposalRequests.of(START_TASK, ToolInputs.of(inputs));
    const goal = textIn(inputs, 'goal');
    const { answer, onlyProposed } = await this.tasks.start(
      {
        kind: 'chat',
        runId: RunId.of(context.runId),
        workspaceId: WorkspaceId.of(context.workspaceId),
        chatId: ChatId.of(context.chatId),
        teamId: TeamId.of(context.teamId),
        approver: null,
        requester:
          context.requester === null ? null : UserId.of(context.requester),
      },
      AgentId.of(context.agentId),
      request,
      textIn(inputs, 'for'),
      goal === null ? null : GoalId.of(goal),
    );

    return onlyProposed
      ? {
          proposed: request.title.value,
          number: answer.number,
          next: `${BECAUSE[onlyProposed]} People see it as a proposal in this conversation and decide.`,
        }
      : {
          started: request.title.value,
          number: answer.number,
          next: 'People see it in this conversation, so do not repeat it to them. You hear how it ends, and get its questions first.',
        };
  }
}
