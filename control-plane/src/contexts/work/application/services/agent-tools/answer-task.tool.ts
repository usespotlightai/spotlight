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
import type { TaskQuestions } from '@work/application/services/task-questions.service';

const HOW = ['answer', 'pass-on'] as const;

export class AnswerTaskTool extends AgentTool {
  readonly declaration: ChatToolDeclaration = {
    tool: 'answer-task',
    description:
      'Answer the question of a task that you started or that somebody handed to you, or pass it on to a person with what you recommend. After a failure, an answer starts the station again.',
    inputs: [
      textInput('task', 'The id of the task', { required: true }),
      textInput(
        'how',
        'answer: the task goes on with your words. pass-on: a person answers, and sees your words',
      ),
      textInput('words', 'Your answer, or what you found and recommend', {
        required: true,
        stdin: true,
      }),
    ],
  };

  constructor(private readonly questions: Pick<TaskQuestions, 'answer'>) {
    super();
  }

  protected async use(
    context: AgentToolContext,
    inputs: AgentToolInputs,
  ): Promise<JsonValue> {
    const how = inputs['how'] ?? 'answer';

    if (!HOW.some((each) => each === how)) {
      throw this.refused(`needs --how to be one of ${HOW.join(', ')}`);
    }

    const task = this.required(inputs, 'task');

    await this.questions.answer(
      AgentId.of(context.agentId),
      TaskId.of(task),
      this.required(inputs, 'words'),
      how === 'pass-on',
    );

    return how === 'pass-on' ? { passedOn: task } : { answered: task };
  }
}
