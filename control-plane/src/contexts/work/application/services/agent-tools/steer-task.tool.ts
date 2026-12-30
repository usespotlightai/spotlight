import type { JsonValue } from '@shared-kernel/domain/json-value';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { ChatToolDeclaration } from '@work/application/ports/chat-tool-extensions.port';
import {
  AgentTool,
  type AgentToolContext,
  type AgentToolInputs,
  textInput,
} from '@work/application/services/agent-tools/agent-tool';
import type { SteerGoalTasks } from '@work/application/services/steer-goal-tasks.service';

const HOW = ['tell', 'cancel'] as const;

export class SteerTaskTool extends AgentTool {
  readonly declaration: ChatToolDeclaration = {
    tool: 'steer-task',
    description:
      'Steer an open task of your goal. Tell it what to change, and its station works on it again. Or cancel it when nobody needs it any more. You can cancel it only while it has no pull request and no person wrote on it.',
    inputs: [
      textInput('task', 'The id of the task', { required: true }),
      textInput(
        'how',
        'tell: its station works on with your words. cancel: the task is deleted, which nobody can undo',
      ),
      textInput('words', 'What is wrong and what to do instead', {
        stdin: true,
      }),
    ],
  };

  constructor(private readonly tasks: Pick<SteerGoalTasks, 'tell' | 'cancel'>) {
    super();
  }

  protected async use(
    context: AgentToolContext,
    inputs: AgentToolInputs,
  ): Promise<JsonValue> {
    const how = HOW.find((each) => each === (inputs['how'] ?? 'tell'));

    if (!how) {
      throw this.refused(`needs --how to be one of ${HOW.join(', ')}`);
    }

    const agent = AgentId.of(context.agentId);
    const task = this.required(inputs, 'task');

    if (how === 'cancel') {
      await this.tasks.cancel(agent, TaskId.of(task));

      return { task, done: 'cancelled' };
    }

    await this.tasks.tell(
      agent,
      TaskId.of(task),
      this.required(inputs, 'words'),
    );

    return { task, done: 'told' };
  }
}
