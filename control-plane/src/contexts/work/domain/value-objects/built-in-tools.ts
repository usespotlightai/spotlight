import {
  OPENING_PULL_REQUESTS,
  PROPOSING_TASKS,
  REVIEWING_PULL_REQUESTS,
} from '@shared-kernel/domain/built-in-skills';
import { InputSchema } from '@shared-kernel/domain/value-objects/input-schema.vo';
import type { SkillKey } from '@shared-kernel/domain/value-objects/skill-key.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';

type ToolWorksOn = 'task' | 'chat';

export interface BuiltInTool {
  readonly worksOn: readonly ToolWorksOn[];
  readonly skill: SkillKey | null;
  readonly declared: DeclaredTool;
  readonly oncePerRun?: true;
}

export const PULL_REQUEST = Tool.of('pull-request');

/** A station with the pull-request tool lands its task's change as a pull request. */
export const opensPullRequests = (tools: readonly Tool[]): boolean =>
  tools.some((each) => each.equals(PULL_REQUEST));

export const CHECKS = Tool.of('checks');

export const OPEN_TASKS = Tool.of('open-tasks');

export const PROPOSE_TASK = Tool.of('propose-task');

export const SETUP_PULL_REQUEST = Tool.of('setup-pull-request');
export const OPEN_PULL_REQUEST = Tool.of('open-pull-request');

export const REVIEW_COMMENT = Tool.of('review-comment');

export const REVIEW = Tool.of('review');

export const BUILT_IN_TOOLS: readonly BuiltInTool[] = [
  {
    worksOn: ['task'],
    skill: OPENING_PULL_REQUESTS,
    declared: DeclaredTool.of({
      tool: PULL_REQUEST,
      readOnly: false,
      description:
        'Open a pull request for the branch of this task in one repository, or change the title and body of the one it has there.',
      inputs: [
        {
          name: 'title',
          schema: InputSchema.ofType('string'),
          description: 'What it does',
          required: true,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'body',
          schema: InputSchema.ofType('string'),
          description:
            'The detail, as Markdown. Without it, an open pull request keeps its body',
          required: false,
          defaulted: false,
          stdin: true,
        },
        {
          name: 'repository',
          schema: InputSchema.ofType('string'),
          description:
            'Which of the line’s repositories, where it works several',
          required: false,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'rest',
          schema: InputSchema.ofType('string'),
          description:
            'Where it does only part of the task and the rest follows in another pull request: the rest, in a line. Spotlight proposes it as a task blocked by this one, for a person to create',
          required: false,
          defaulted: false,
          stdin: false,
        },
      ],
    }),
  },
  {
    worksOn: ['task'],
    skill: null,
    declared: DeclaredTool.of({
      tool: CHECKS,
      readOnly: true,
      description:
        'Read the checks on the head commit of each pull request of this task: its state (passing, pending while any check has not finished, failing once any check failed, cancelled when a check was cancelled or went stale and none failed, as when a newer push superseded it, or none while GitHub reports no check yet), each check with its state (passed, pending, failed or cancelled), status and conclusion, and for each failed one the failed step and the end of the log of its job from GitHub Actions.',
      inputs: [],
    }),
  },
  {
    worksOn: ['task'],
    skill: REVIEWING_PULL_REQUESTS,
    declared: DeclaredTool.of({
      tool: REVIEW_COMMENT,
      readOnly: false,
      description:
        'Leave a comment on a line of the pull request this task reviews. Spotlight stores it until the review is submitted.',
      inputs: [
        {
          name: 'path',
          schema: InputSchema.ofType('string'),
          description: 'The file, from the root of the repository',
          required: true,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'line',
          schema: InputSchema.ofType('number'),
          description: 'The line it is about, or the last of several',
          required: true,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'start-line',
          schema: InputSchema.ofType('number'),
          description: 'The first line, where it is about several',
          required: false,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'side',
          schema: InputSchema.ofType('string'),
          description:
            'new for a line the pull request leaves, old for one it removes',
          required: false,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'body',
          schema: InputSchema.ofType('string'),
          description: 'What is wrong and what would fix it, as Markdown',
          required: true,
          defaulted: false,
          stdin: true,
        },
      ],
    }),
  },
  {
    worksOn: ['task'],
    skill: REVIEWING_PULL_REQUESTS,
    oncePerRun: true,
    declared: DeclaredTool.of({
      tool: REVIEW,
      readOnly: false,
      description:
        'Submit the comments left so far as one review of the pull request this task reviews.',
      inputs: [
        {
          name: 'verdict',
          schema: InputSchema.ofType('string'),
          description: 'comment, approve or request-changes',
          required: false,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'body',
          schema: InputSchema.ofType('string'),
          description: 'What the review comes down to, as Markdown',
          required: false,
          defaulted: false,
          stdin: true,
        },
      ],
    }),
  },
  {
    worksOn: ['task', 'chat'],
    skill: null,
    declared: DeclaredTool.of({
      tool: OPEN_TASKS,
      readOnly: true,
      description:
        'List the open tasks, each with its id, the start of its description and its last note. A station run sees the other tasks on the line of its task. A chat sees the tasks on the lines of its team, with the line of each. Name one task to read its whole description and last note.',
      inputs: [
        {
          name: 'task',
          schema: InputSchema.ofType('string'),
          description:
            'The id of one of these tasks, to read its whole description and last note instead of the list',
          required: false,
          defaulted: false,
          stdin: false,
        },
      ],
    }),
  },
  {
    worksOn: ['task', 'chat'],
    skill: PROPOSING_TASKS,
    declared: DeclaredTool.of({
      tool: PROPOSE_TASK,
      readOnly: false,
      description:
        'Propose a task for a person to create at a station. Nothing is created until they accept it.',
      inputs: [
        {
          name: 'line',
          schema: InputSchema.ofType('string'),
          description: 'The line it belongs on, by its key',
          required: true,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'station',
          schema: InputSchema.ofType('string'),
          description: 'The station on that line to start it at, by its key',
          required: true,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'title',
          schema: InputSchema.ofType('string'),
          description: 'What the task is, in a line',
          required: true,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'description',
          schema: InputSchema.ofType('string'),
          description: 'What whoever works it needs to know, as Markdown',
          required: false,
          defaulted: false,
          stdin: true,
        },
        {
          name: 'base',
          schema: InputSchema.ofType('string'),
          description:
            'The branch the task starts from and opens its pull request into, as in release/1.x or the branch of the task it builds on. Leave it out for the default branch.',
          required: false,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'attach',
          schema: InputSchema.of({ type: 'array', items: { type: 'string' } }),
          description:
            'A file attached to this chat or task that the new task needs, by its path. Repeat for each file.',
          required: false,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'replaces',
          schema: InputSchema.of({ type: 'array', items: { type: 'string' } }),
          description:
            'The number of an earlier proposal that this one replaces. Repeat for each proposal, or name them as one list, as in 1,2.',
          required: false,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'blocked-by',
          schema: InputSchema.of({ type: 'array', items: { type: 'string' } }),
          description:
            'The number of an earlier proposal, the id of this task, or the id of any open task of the team, that must be completed before the new task starts. open-tasks lists the open tasks of this line in a station run, and of the team in a chat. The new task waits in Backlog and starts by itself when each is completed. Repeat for each one, or name them as one list, as in 1,2.',
          required: false,
          defaulted: false,
          stdin: false,
        },
      ],
    }),
  },
  {
    worksOn: ['chat'],
    skill: null,
    declared: DeclaredTool.of({
      tool: SETUP_PULL_REQUEST,
      readOnly: false,
      description:
        'Open the pull request with the team’s configuration, from a branch pushed to the configuration’s repository.',
      inputs: [
        {
          name: 'branch',
          schema: InputSchema.ofType('string'),
          description: 'The branch pushed, as in spotlight-configuration',
          required: true,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'title',
          schema: InputSchema.ofType('string'),
          description: 'What it does',
          required: true,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'body',
          schema: InputSchema.ofType('string'),
          description: 'The decisions and the plan, as Markdown',
          required: false,
          defaulted: false,
          stdin: true,
        },
      ],
    }),
  },
  {
    worksOn: ['chat'],
    skill: null,
    declared: DeclaredTool.of({
      tool: OPEN_PULL_REQUEST,
      readOnly: false,
      description:
        'Open the pull request of a change you made in this chat, from a branch you pushed. The task that tracks it waits on hold at the line’s pull request station.',
      inputs: [
        {
          name: 'repository',
          schema: InputSchema.ofType('string'),
          description:
            'The repository of the change, as in owner/name. Needed when the chat has more than one.',
          required: false,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'branch',
          schema: InputSchema.ofType('string'),
          description: 'The branch you pushed, as in fix/video-icons',
          required: true,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'base',
          schema: InputSchema.ofType('string'),
          description:
            'The branch the change goes into, as in release/1.x. Leave it out for the default branch.',
          required: false,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'title',
          schema: InputSchema.ofType('string'),
          description: 'What the change does',
          required: true,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'line',
          schema: InputSchema.ofType('string'),
          description:
            'The key of the line that tracks the pull request. Needed when more than one line works on the repository.',
          required: false,
          defaulted: false,
          stdin: false,
        },
        {
          name: 'body',
          schema: InputSchema.ofType('string'),
          description: 'What changed and why, as Markdown',
          required: false,
          defaulted: false,
          stdin: true,
        },
      ],
    }),
  },
];

export const builtInToolsForChat = (chat: {
  readonly settingUp: boolean;
}): readonly BuiltInTool[] =>
  builtInToolsFor('chat').filter((each) =>
    chat.settingUp
      ? !each.declared.tool.equals(OPEN_PULL_REQUEST)
      : !each.declared.tool.equals(SETUP_PULL_REQUEST),
  );

export const builtInTool = (tool: Tool): BuiltInTool | null =>
  BUILT_IN_TOOLS.find((each) => each.declared.tool.equals(tool)) ?? null;

const builtInToolsFor = (worksOn: ToolWorksOn): readonly BuiltInTool[] =>
  BUILT_IN_TOOLS.filter((each) => each.worksOn.includes(worksOn));
