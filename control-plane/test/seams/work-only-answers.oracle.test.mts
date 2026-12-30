// An agent proposed a task, and somebody accepted it. What may the agent do about its questions?
//
//   text from outside led to it; it asks                       // → juno's run reads, proposes, answers this task, no more
//   ... juno takes it over by itself                           // → refused
//   ... maya tags juno, and juno only says what it thinks      // → as before
//   ... maya tags juno, and juno takes it over                 // → all its tools from the next question on
//   ... maya tags milo, and milo takes it over                 // → milo has it, with all its tools
//   the team led to it                                         // → all its tools
import type { AgentSpendingPort } from '@agents/application/ports/agent-spending.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { RunsPort } from '@runs/application/ports/runs.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { AgentWakeUps } from '@work/application/services/agent-wake-ups.service';
import { standInsAmong } from '@work/application/services/main-chat-stand-ins.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import {
  actingAs,
  LINE,
  openFrom,
  PEOPLE,
  RANK,
  START,
  stationAt,
  TEAM,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { InvalidTaskTransitionError } from '@work/domain/exceptions/invalid-task-transition.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatPush } from '@work/domain/services/chat-push';
import { Branch } from '@work/domain/value-objects/branch.vo';
import {
  ANSWER_TASK,
  OPEN_PULL_REQUEST,
  PROPOSE_TASK,
} from '@work/domain/value-objects/built-in-tools';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import type { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';
import { RefUpdate } from '@work/domain/value-objects/ref-update.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { WEB } from './agent-chats-at-once';
import { noting, saying, seen, sequences } from './histories';

const LED_BY = ['the team', 'text from outside'] as const;

const STEPS = [
  'the task asks, and maya answers',
  'maya tags juno',
  'maya tags milo',
  'juno says what it thinks',
  'juno takes it over',
  'milo takes it over',
  'another server loads it',
] as const;

type Step = (typeof STEPS)[number];

interface History {
  readonly ledBy: (typeof LED_BY)[number];
  readonly steps: readonly Step[];
}

const HISTORIES: readonly History[] = LED_BY.flatMap((ledBy) =>
  sequences(STEPS, 4).map((steps) => ({ ledBy, steps })),
);

// ---- What is owed ----

const ALL = [
  'read',
  'propose',
  'answer this task',
  'answer another task',
  'take this task over',
  'write elsewhere',
  'open a pull request',
  'push',
] as const;

const ONLY_ANSWERS = ['read', 'propose', 'answer this task'] as const;

interface Owed {
  readonly refused: readonly number[];
  readonly follower: string;
  // By itself, in its run for the next question.
  readonly mayDo: readonly string[];
}

const owed = ({ ledBy, steps }: History): Owed => {
  const tagged = new Set<string>();
  const refused: number[] = [];
  let follower = 'juno';
  let isLimited = ledBy === 'text from outside';

  for (const [at, step] of steps.entries()) {
    if (step === 'maya tags juno' || step === 'maya tags milo') {
      tagged.add(step.slice('maya tags '.length));
    }

    if (step === 'juno says what it thinks') {
      if (follower !== 'juno' && !tagged.has('juno')) {
        refused.push(at);
      }
    }

    if (step === 'juno takes it over' || step === 'milo takes it over') {
      const by = step.slice(0, 4);

      if (tagged.has(by) || (by === follower && !isLimited)) {
        follower = by;
        isLimited = false;
      } else {
        refused.push(at);
      }
    }
  }

  return { refused, follower, mayDo: isLimited ? ONLY_ANSWERS : ALL };
};

// ---- What happens ----

const AGENTS = {
  juno: SpeakingAgent.of({ id: 'juno', name: 'Juno' }),
  milo: SpeakingAgent.of({ id: 'milo', name: 'Milo' }),
};

const said = (voice: Voice) => ({
  line: LINE,
  body: TaskNoteBody.of('The users table.'),
  at: START,
  voice,
});

const asks = (task: Task): Task =>
  task.askedAbout(said(Voice.station()), task.currentRunId);

const tags = (task: Task, agent: SpeakingAgent): Task =>
  task.tagAgents(
    [agent],
    said(Voice.person(PEOPLE.maya)),
    actingAs(PEOPLE.maya),
    TEAM,
  );

const after = (task: Task, step: Step): Task => {
  switch (step) {
    case 'the task asks, and maya answers': {
      const asked = asks(task);

      return asked.answerAs(
        actingAs(PEOPLE.maya),
        openFrom(asked),
        said(Voice.person(PEOPLE.maya)),
      );
    }
    case 'maya tags juno':
      return tags(task, AGENTS.juno);
    case 'maya tags milo':
      return tags(task, AGENTS.milo);
    case 'juno says what it thinks':
      return task.passedToPeople(said(Voice.agent(AGENTS.juno)));
    case 'juno takes it over':
      return task.takenOver(said(Voice.agent(AGENTS.juno)));
    case 'milo takes it over':
      return task.takenOver(said(Voice.agent(AGENTS.milo)));
    case 'another server loads it':
      return Task.rehydrate({ ...task });
  }
};

// The thread that opens for what the task asks now, with its run.
const threadOf = async (task: Task): Promise<Chat> => {
  const agent = present(task.follower).id;
  const ask = present(task.pendingAsk).position;
  const main = Chat.openMain({
    workspaceId: LINE.workspaceId,
    teamId: TEAM_ID,
    agent,
    title: ChatTitle.of('Main'),
    now: START,
    newId: () => 'main',
  });
  let thread: Chat | null = null;

  await new AgentWakeUps(
    partial<ChatRepository>({
      find: async (id) => (id.equals(main.id) ? main : null),
      add: async (chat) => {
        thread = chat;
      },
    }),
    {
      takenUp: async (chat) => chat.assignRun(RunId.of('run_1'), START),
    },
    partial<WakeUpsPort>({}),
    partial<AgentSpendingPort>({}),
    partial<RunsPort>({}),
    standInsAmong(() => [main]),
    { inTransaction: (work) => work() },
    { now: () => START, sleep: async () => {} },
    { hasMain: async () => true },
    { find: async () => task },
  ).onAdmitted({
    kind: 'agents.wake-up-admitted.v1',
    wakeUpId: 'wake_1',
    agentId: agent.value,
    workspaceId: LINE.workspaceId.value,
    teamId: TEAM_ID.value,
    place: { kind: 'question', reference: `${task.id.value}:${ask.value}` },
    trust: 'internal',
    causes: [
      {
        kind: 'task-asked',
        key: `task-asked:${task.id.value}:${ask.value}`,
        subject: task.title.value,
        instruction: null,
        late: false,
        happened: null,
      },
    ],
  });

  return present<Chat>(thread);
};

const doneIn = (chat: Chat, task: Task): readonly string[] => {
  const uses = (tool: Tool, readOnly = false): boolean =>
    chat.toolRefusal(partial<DeclaredTool>({ tool, readOnly })) === null;
  const answers = (id: TaskId, how: 'answer' | 'take-over'): boolean =>
    uses(ANSWER_TASK) &&
    chat.answerRefusal(id, how, present(task.pendingAsk).position) === null;
  const goes: Record<(typeof ALL)[number], boolean> = {
    read: uses(Tool.of('github.read-issue'), true),
    propose: uses(PROPOSE_TASK),
    'answer this task': answers(task.id, 'answer'),
    'answer another task': answers(TaskId.of('task_other'), 'answer'),
    'take this task over': answers(task.id, 'take-over'),
    'write elsewhere': uses(Tool.of('github.create-issue')),
    'open a pull request': uses(OPEN_PULL_REQUEST),
    push:
      ChatPush.refusal({
        chat: chat.id,
        update: RefUpdate.of({
          ref: 'refs/heads/fix/login',
          from: '0'.repeat(40),
          to: 'a'.repeat(40),
        }),
        defaultBranch: Branch.of('main'),
        owner: null,
        repository: WEB,
        limit: chat.pushLimit,
        replacedFrom: null,
      }) === null,
  };

  return ALL.filter((each) => goes[each]);
};

const lived = async ({ ledBy, steps }: History): Promise<Owed> => {
  const refused: number[] = [];
  let task = Task.add({
    line: LINE,
    at: stationAt('implementation').id,
    title: TaskTitle.of('Fix the login'),
    rank: RANK,
    createdBy: PEOPLE.maya,
    proposedByAgent: AGENTS.juno,
    proposedFromOutside: ledBy === 'text from outside',
    now: START,
    newId: () => 'task_1',
  });

  for (const [at, step] of steps.entries()) {
    try {
      task = after(task, step);
    } catch (error) {
      if (!(error instanceof InvalidTaskTransitionError)) {
        throw error;
      }

      refused.push(at);
    }
  }

  const asking = asks(task);

  return {
    refused,
    follower: present(asking.follower).id.value,
    mayDo: doneIn(await threadOf(asking), asking),
  };
};

const LAW = 'the agent may do only what the origin of the task allows';

oracleProperty({
  id: 'work-only-answers',
  law: {
    statement:
      'When text from outside led an agent to propose a task, the run for each question of it may by itself only read, propose, and answer that one task. That stays so whatever is asked, answered or said there, and once the task is loaded again. The agent cannot lift it by itself. It ends when an agent takes the task over that a person tagged there, whichever agent that is. For a task that the team led to, nothing limits the run.',
    authority:
      "The owner's decision on a task that an agent proposed because of text from outside: 'Yes, but only answer'. proposals/line-agent.md: 'there it can only read, propose and answer. If more is needed, it asks a person.'",
    limits:
      'The main chat of the agent read no text from outside: work-question-places has that. What a run in such a thread may do once a person writes there is in agent-chats-only-answer, and who follows a task that somebody accepts in work-accepted-proposals.',
  },
  owns: [
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.takenOver',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.followedBy',
    'src/contexts/work/application/services/agent-wake-ups.service.ts#AgentWakeUps.openingOf',
  ],
  histories: HISTORIES,
  label: ({ ledBy, steps }) =>
    `led by ${ledBy}; ${steps.join(', ') || 'nothing happens'}`,
  model: owed,
  driver: noting(async (history, observe) => {
    observe('ends', await lived(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('ends', LAW, seen(observations, 'ends'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it may do nothing',
      law: LAW,
      history: { enumerated: 0 },
      corrupt: saying('ends', { refused: [], follower: 'juno', mayDo: [] }),
    },
  ],
});
