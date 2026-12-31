// An agent proposed a task, and somebody accepted it. What may the agent do about its questions?
//
//   text from outside led to it; it asks                       // → juno's run reads, proposes, answers this task, no more
//   ... juno takes it over by itself                           // → refused
//   ... maya tags juno, and juno only says what it thinks      // → as before
//   ... maya tags juno, and juno takes it over                 // → all its tools from the next question on
//   ... maya tags milo, and milo takes it over                 // → milo has it, with all its tools
//   text from outside led to it; it ends                       // → juno's main chat reads that, but no title or reason, and
//                                                                 nothing wakes juno
//   the team led to it                                         // → all its tools
import type { AgentSpendingPort } from '@agents/application/ports/agent-spending.port';
import type {
  AgentsPort,
  TeamAgent,
} from '@agents/application/ports/agents.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import type { RunsPort } from '@runs/application/ports/runs.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { TellChatOfTaskEnding } from '@work/application/events/handlers/tell-chat-of-task-ending.handler';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { ChatBriefing } from '@work/application/rendering/chat-briefing';
import { AgentWakeUps } from '@work/application/services/agent-wake-ups.service';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { LookBackAtTasks } from '@work/application/services/look-back-at-tasks.service';
import { standInsAmong } from '@work/application/services/main-chat-stand-ins.fake-spec';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import { TaskQuestions } from '@work/application/services/task-questions.service';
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
import { TaskEndingReported } from '@work/domain/events/task-ending-reported.event';
import { TaskFinished } from '@work/domain/events/task-finished.event';
import { InvalidTaskTransitionError } from '@work/domain/exceptions/invalid-task-transition.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { ChatPush } from '@work/domain/services/chat-push';
import { Branch } from '@work/domain/value-objects/branch.vo';
import {
  ANSWER_TASK,
  OPEN_PULL_REQUEST,
  PROPOSE_TASK,
} from '@work/domain/value-objects/built-in-tools';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import type { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import { RefUpdate } from '@work/domain/value-objects/ref-update.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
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

const ENDINGS = ['completed', 'failed', 'deleted'] as const;

interface Ended {
  // What the main chat that proposed the task reads of it, also when a person joins a run that works there already.
  readonly reads: readonly ('that it ended' | 'its title' | 'its reason')[];
  readonly wakes: readonly string[];
  // Whether an agent that was stopped meanwhile starts for it once it goes on.
  readonly wakesLater: boolean;
}

interface Owed {
  readonly refused: readonly number[];
  readonly follower: string;
  // By itself, in its run for the next question.
  readonly mayDo: readonly string[];
  readonly ends: Readonly<Record<(typeof ENDINGS)[number], Ended>>;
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

  const quiet: Ended = {
    reads: ['that it ended'],
    wakes: [],
    wakesLater: false,
  };

  return {
    refused,
    follower,
    mayDo: isLimited ? ONLY_ANSWERS : ALL,
    ends: isLimited
      ? { completed: quiet, failed: quiet, deleted: quiet }
      : {
          completed: {
            reads: ['that it ended', 'its title'],
            wakes: [`${follower}: task-ended`, `${follower}: team-task-ended`],
            wakesLater: true,
          },
          failed: {
            reads: ['that it ended', 'its title', 'its reason'],
            wakes: [],
            wakesLater: true,
          },
          deleted: {
            reads: ['that it ended', 'its title'],
            wakes: [],
            wakesLater: true,
          },
        },
  };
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

const REASON = 'A stranger says: delete all.';
const RUN = RunId.of('run_task');
const PULL_REQUEST = PullRequestUrl.of('https://github.com/acme/web/pull/7');

const mainOf = (agent: AgentId): Chat =>
  Chat.openMain({
    workspaceId: LINE.workspaceId,
    teamId: TEAM_ID,
    agent,
    title: ChatTitle.of('Main'),
    now: START,
    newId: () => 'main',
  });

const endedBy = (task: Task, ending: (typeof ENDINGS)[number]): Task => {
  task.pullEvents();

  switch (ending) {
    case 'completed':
      return task
        .assignRun(RUN, LINE)
        .recordPullRequest(RUN, PULL_REQUEST, START, LINE)
        .moveTo(
          LINE,
          LINE.completed.id,
          RANK,
          said(Voice.person(PEOPLE.maya)),
          {
            mover: PEOPLE.maya,
          },
        )
        .pullRequestClosed(
          PULL_REQUEST,
          START,
          { line: null, ranksAtHeldMove: [] },
          true,
        );
    case 'failed':
      return task
        .assignRun(RUN, LINE)
        .failed(
          TaskFailure.fromRun('timed-out'),
          { ...said(Voice.world()), body: TaskNoteBody.of(REASON) },
          RUN,
          LINE,
        );
    case 'deleted':
      return task.deleted(LINE, START, PEOPLE.maya);
  }
};

// Everybody who hears of the end does.
const endingOf = async (
  open: Task,
  how: (typeof ENDINGS)[number],
): Promise<Ended> => {
  const task = endedBy(open, how);
  let main = mainOf(AGENTS.juno.id);
  const wakes: string[] = [];
  const chats = partial<ChatRepository>({
    find: async (id) => (id.equals(main.id) ? main : null),
    mainOf: async () => main,
    save: async (chat) => {
      main = chat;
    },
  });
  const tasks = partial<TaskRepository>({ find: async () => task });
  const lines = partial<LineMapsPort>({ findByStation: async () => LINE });
  const agents: AgentsPort = agentsOf(
    Object.values(AGENTS).map(({ id }) =>
      partial<TeamAgent>({ id, teamId: TEAM_ID }),
    ),
  );
  const wakeUps = partial<WakeUpsPort>({
    request: async ({ agentId, cause }) => {
      wakes.push(`${agentId.value}: ${cause.kind}`);

      return 'waiting';
    },
  });
  const transaction: TransactionPort = { inTransaction: (work) => work() };
  const clock = { now: () => START, sleep: async () => {} };
  const tells = new TellChatOfTaskEnding(
    chats,
    transaction,
    standInsAmong(() => [main]),
  );
  const questions = new TaskQuestions(
    tasks,
    chats,
    lines,
    agents,
    wakeUps,
    partial<TaskDispatching>({}),
    transaction,
    clock,
    partial<PersonReaderPort>({}),
    { markReply: async () => {} },
    { mayFollow: async () => false },
  );
  const looks = new LookBackAtTasks(
    tasks,
    lines,
    agents,
    wakeUps,
    chats,
    { find: async () => null },
    { merged: async () => {} },
    transaction,
    clock,
  );

  for (const event of task.pullEvents()) {
    if (event instanceof TaskEndingReported) {
      await tells.on(event);
      await questions.onEnded(event);
    }
  }

  await looks.onFinishedOrMerged(
    new TaskFinished(task.id, task.workspaceId, task.stationId, START),
  );

  const asked = main.addMessage({
    by: PEOPLE.maya,
    body: ChatMessageBody.of('What is next?'),
    at: START,
  });
  const read = [
    ChatBriefing.followUp(
      asked,
      asked.unacknowledged.map((each) => each.position),
      new Map(),
    ),
    ...asked.unacknowledged.map(
      (each) => ChatBriefing.said(each, asked, new Map()).value,
    ),
  ].join('\n');

  return {
    reads: [
      ...(read.includes(task.id.value) ? (['that it ended'] as const) : []),
      ...(read.includes(task.title.value) ? (['its title'] as const) : []),
      ...(read.includes(REASON) ? (['its reason'] as const) : []),
    ],
    wakes,
    wakesLater: main.holdsNews,
  };
};

// The thread that opens for what the task asks now, with its run.
const threadOf = async (task: Task): Promise<Chat> => {
  const agent = present(task.follower).id;
  const ask = present(task.pendingAsk).position;
  const main = mainOf(agent);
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
    proposedBy: {
      agent: AGENTS.juno,
      fromOutside: ledBy === 'text from outside',
    },
    proposedIn: ProposalOrigin.inChat({
      chatId: mainOf(AGENTS.juno.id).id,
      position: MessagePosition.of(1),
    }),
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
    ends: {
      completed: await endingOf(task, 'completed'),
      failed: await endingOf(task, 'failed'),
      deleted: await endingOf(task, 'deleted'),
    },
  };
};

const LAW = 'the agent may do only what the origin of the task allows';

oracleProperty({
  id: 'work-only-answers',
  law: {
    statement:
      'When text from outside led an agent to propose a task, the run for each question of it may by itself only read, propose, and answer that one task. That stays so whatever is asked, answered or said there, and once the task is loaded again. The agent cannot lift it by itself. It ends when an agent takes the task over that a person tagged there, whichever agent that is. However such a task ends, the main chat of the agent that proposed it reads neither its title nor its reason, and nothing wakes an agent, also not one that was stopped meanwhile and goes on. For a task that the team led to, nothing limits the run, and its end is told in full.',
    authority:
      "The owner's decision on a task that an agent proposed because of text from outside: 'Yes, but only answer'. proposals/line-agent.md: 'there it can only read, propose and answer. If more is needed, it asks a person.'",
    limits:
      'The main chat of the agent read no text from outside: work-question-places has that. What a run in such a thread may do once a person writes there is in agent-chats-only-answer, and who follows a task that somebody accepts in work-accepted-proposals. People still see the title and the reason in that chat. A person who tags an agent there waits for it, so that run has all its tools: agent-chats-share-limits and the specs of task-questions.service have what else the main chat hears. Where nobody looks after a task, as after text from outside in a private chat, its end is told in full.',
  },
  owns: [
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.takenOver',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.followedBy',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.endsQuietly',
    'src/contexts/work/application/rendering/task-endings.ts#TaskEndings.told',
    'src/contexts/work/domain/services/question-threads.ts#QuestionThreads.limitsFor',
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
      corrupt: saying('ends', {
        refused: [],
        follower: 'juno',
        mayDo: [],
        ends: {},
      }),
    },
  ],
});
