import type { JsonValue } from '@shared-kernel/domain/json-value';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type {
  ChatToolDeclaration,
  ChatToolExtensionContext,
} from '@work/application/ports/chat-tool-extensions.port';
import { FollowedTasksBriefing } from '@work/application/rendering/followed-tasks-briefing';
import {
  AgentTool,
  type AgentToolContext,
  type AgentToolInputs,
  textInput,
} from '@work/application/services/agent-tools/agent-tool';
import type { FollowedTasks } from '@work/application/services/followed-tasks.service';
import type {
  AnswerWay,
  TaskQuestions,
} from '@work/application/services/task-questions.service';
import { UnknownChatError } from '@work/domain/exceptions/unknown-chat.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ANSWER_TASK } from '@work/domain/value-objects/built-in-tools';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';

const DONE: Readonly<Record<AnswerWay | 'late', string>> = {
  answer: 'answered',
  'pass-on': 'told people',
  'take-over': 'taken over',
  late: 'told people, not answered: they have the question by now, so they read your words as advice. You can answer once somebody tags you there',
};

const HOW = ['answer', 'pass-on', 'take-over'] as const;

export class AnswerTaskTool extends AgentTool {
  readonly declaration: ChatToolDeclaration = {
    tool: ANSWER_TASK.value,
    description:
      'Answer the question of a task that you started or proposed, that you look after for your line, or that somebody handed to you, or pass it on to a person with what you recommend. After a failure, an answer starts the station again. A person answers after they stopped the run or corrected an agent, when the station fails again or Spotlight finds the same problem again, and after 3 answers by agents in a row. You can answer then only if somebody tagged you on the task since.',
    inputs: [
      textInput('task', 'The id of the task', { required: true }),
      textInput(
        'how',
        'answer: the task goes on with your words. pass-on: people read your words, also where the task came from, and the task keeps waiting. It also works when the task asks nothing. take-over: you go first on its later questions, when a person asked you to',
      ),
      textInput('words', 'Your answer, or what you found and recommend', {
        required: true,
        stdin: true,
      }),
    ],
  };

  constructor(
    private readonly chats: Pick<ChatRepository, 'find'>,
    private readonly questions: Pick<TaskQuestions, 'answer'>,
    private readonly followed: Pick<FollowedTasks, 'overviewToBrief'>,
  ) {
    super();
  }

  protected override async briefed(
    agentId: string,
    { teamId }: ChatToolExtensionContext,
  ): Promise<string | null> {
    return FollowedTasksBriefing.section(
      await this.followed.overviewToBrief(
        AgentId.of(agentId),
        TeamId.of(teamId),
      ),
    );
  }

  protected async use(
    context: AgentToolContext,
    inputs: AgentToolInputs,
  ): Promise<JsonValue> {
    const how = HOW.find((each) => each === (inputs['how'] ?? 'answer'));

    if (!how) {
      throw this.refused(`needs --how to be one of ${HOW.join(', ')}`);
    }

    const task = this.required(inputs, 'task');

    const chat = await this.chats.find(ChatId.of(context.chatId));

    if (!chat) {
      throw new UnknownChatError(context.chatId);
    }

    const done = await this.questions.answer(
      AgentId.of(context.agentId),
      TaskId.of(task),
      this.required(inputs, 'words'),
      how,
      RunId.of(context.runId),
      chat,
    );

    return { task, done: DONE[done] };
  }
}
