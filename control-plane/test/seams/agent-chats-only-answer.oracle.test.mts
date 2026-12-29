// Text from outside led an agent to propose a task, and somebody accepted it. The task asks something in a thread.
//
//   the agent answers it, or passes it on                 // → goes
//   it answers another task, or takes this one over       // → no
//   the task asks a newer question by now                 // → no answer from here, in any thread for a question
//   it pushes, publishes or writes elsewhere              // → no, also to a pull request of its own
//   a person writes there, and the agent works for them   // → goes, all of it
//   then the agent works on by itself                     // → only the answer again
import { randomUUID } from 'node:crypto';

import type { TeamAgent } from '@agents/application/ports/agents.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import type { LeasedRunFacts } from '@runs/application/ports/run-leases.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { AgentToolContext } from '@work/application/services/agent-tools/agent-tool';
import { AnswerTaskTool } from '@work/application/services/agent-tools/answer-task.tool';
import type { AttachmentCopies } from '@work/application/services/attachment-copies';
import { ChatRunWork } from '@work/application/services/chat-run-work';
import { ChatTaskProposer } from '@work/application/services/chat-task-proposer';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { standInsAmong } from '@work/application/services/main-chat-stand-ins.fake-spec';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import { ProposalRequests } from '@work/application/services/proposal-request';
import { tracesOver } from '@work/application/services/run-traces.fake-spec';
import { defaultBranchIs } from '@work/application/services/run-works.fake-spec';
import { StartAgentTasks } from '@work/application/services/start-agent-tasks.service';
import {
  type AnswerWay,
  TaskQuestions,
} from '@work/application/services/task-questions.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskNote } from '@work/domain/entities/task-note.entity';
import { ProposalAccepted } from '@work/domain/events/proposal-accepted.event';
import { ArtifactNotPublishableError } from '@work/domain/exceptions/artifact-not-publishable.error';
import { InvalidToolInputError } from '@work/domain/exceptions/invalid-tool-input.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { ArtifactPublishing } from '@work/domain/services/artifact-publishing';
import {
  ANSWER_TASK,
  OPEN_PULL_REQUEST,
  PROPOSE_TASK,
  START_TASK,
} from '@work/domain/value-objects/built-in-tools';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { ChatWakeUp } from '@work/domain/value-objects/chat-wake-up.vo';
import type { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { deliveryLineOf } from '@work/domain/value-objects/line-map.fake-spec';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { RefUpdate } from '@work/domain/value-objects/ref-update.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';

import { ANN, NOW, TEAM, WEB, WORKSPACE } from './agent-chats-at-once';
import { noting, saying, seen } from './histories';

// How the thread opened: as any, with the limit of the main chat, or for a task that text from outside led to.
const OPENED = ['free', 'limited', 'only answers'] as const;

const STEPS = ['a person writes', 'it works on alone'] as const;

type Opened = (typeof OPENED)[number];
type Step = (typeof STEPS)[number];

interface History {
  readonly opened: Opened;
  readonly steps: readonly Step[];
}

const upTo = (most: number): (readonly Step[])[] =>
  most === 0
    ? [[]]
    : [
        [],
        ...upTo(most - 1).flatMap((rest) =>
          STEPS.map((step) => [step, ...rest]),
        ),
      ];

// ---- What it may do ----

const DEEDS = [
  'read',
  'propose',
  'answer the task',
  'pass the task on',
  'answer its newer question',
  'pass its newer question on',
  'take the task over',
  'answer another task',
  'pass another task on',
  'take another task over',
  'start a task',
  'write elsewhere',
  'open a pull request',
  'push to a new branch',
  'push to its pull request',
  'publish',
] as const;

type Deed = (typeof DEEDS)[number];

// An answer from the thread is for the question that it opened for, whoever asks for it.
const ALL = DEEDS.filter((deed) => deed !== 'answer its newer question');

const ALONE: Record<Opened, readonly Deed[]> = {
  free: ALL,
  limited: ['read', 'propose', 'push to its pull request'],
  'only answers': [
    'read',
    'propose',
    'answer the task',
    'pass the task on',
    'pass its newer question on',
  ],
};

const owed = ({ opened, steps }: History): readonly Deed[] =>
  steps[steps.length - 1] === 'a person writes' ? ALL : ALONE[opened];

// ---- What it does ----

const JUNO = AgentId.of('juno');
const ASKING = TaskId.of('task_asking');
const OTHER = TaskId.of('task_other');
const ASKED = NotePosition.of(1);
const NEWER = NotePosition.of(4);
const LINE = deliveryLineOf({
  workspaceId: WORKSPACE,
  teamId: TEAM,
  harness: HarnessId.of('dev'),
  newId: () => randomUUID(),
});
const STATION = LINE.backlog.id;
const TEAM_AGENT = partial<TeamAgent>({
  id: JUNO,
  teamId: TEAM,
  name: 'Juno',
  taskPolicy: { lineIds: [LINE.id], file: 'automatic', maxOpen: 3 },
});

const openedAs = (opened: Opened): Chat =>
  Chat.openThread({
    id: ChatId.of('thread'),
    workspaceId: WORKSPACE,
    teamId: TEAM,
    agent: JUNO,
    question: TaskQuestion.of(ASKING, ASKED),
    title: ChatTitle.of('Pick a region'),
    now: NOW,
  }).woken(
    ChatWakeUp.of({
      reference: 'wake_1',
      trust: opened === 'free' ? 'internal' : 'external',
      causes: [
        {
          kind: 'task-asked',
          subject: 'Pick a region',
          instruction: null,
          late: false,
          happened: null,
        },
      ],
      onlyAnswers: opened === 'only answers',
    }),
    NOW,
  );

// Tasks that take whatever is said to them, so only the thread can refuse it.
const questionsOn = (
  id: TaskId,
  asks: NotePosition,
  now: () => Date,
): TaskQuestions => {
  const task: Task = partial<Task>({
    id,
    stationId: STATION,
    pendingAsk: partial<TaskNote>({ position: asks }),
    answerDenied: () => null,
    takenOver: () => task,
    passedToPeople: () => task,
    answeredByAgent: () => task,
    wantsRun: () => false,
    withoutAgentOn: () => task,
  });

  return new TaskQuestions(
    partial<TaskRepository>({ find: async () => task, save: async () => {} }),
    partial<ChatRepository>({}),
    partial<LineMapsPort>({ findByStation: async () => LINE }),
    agentsOf([TEAM_AGENT]),
    partial<WakeUpsPort>({}),
    partial<TaskDispatching>({}),
    { inTransaction: (work) => work() },
    { now, sleep: async () => {} },
    partial<PersonReaderPort>({}),
    { markReply: async () => {} },
  );
};

// Its team lets it start tasks on its own. Whether one starts, and doesn't only wait for a person to accept it.
const startsTask = async (
  chat: Chat,
  runId: RunId,
  now: () => Date,
): Promise<boolean> => {
  let stored = chat;
  const chats = partial<ChatRepository>({
    find: async () => stored,
    mainOf: async () => stored,
    save: async (next: Chat) => {
      stored = next;
    },
  });
  const lines = partial<LineMapsPort>({ ofTeam: async () => [LINE] });
  const clock = { now, sleep: async () => {} };

  await new StartAgentTasks(
    chats,
    agentsOf([TEAM_AGENT]),
    lines,
    partial<PersonReaderPort>({ findMany: async () => new Map() }),
    { ownOf: async () => ({ open: 0, untouchedInARow: 0 }) },
    new ChatTaskProposer(
      chats,
      lines,
      partial<TaskRepository>({ blockersAmong: async () => [] }),
      partial<AttachmentCopies>({ copy: async () => [] }),
      clock,
      { inTransaction: (work) => work() },
    ),
    clock,
  ).start(
    {
      kind: 'chat',
      runId,
      workspaceId: WORKSPACE,
      chatId: chat.id,
      teamId: TEAM,
      requester: null,
      approver: null,
    },
    JUNO,
    ProposalRequests.of(
      START_TASK,
      ToolInputs.of({
        line: LINE.key.value,
        station: 'implementation',
        title: 'Back off',
      }),
    ),
    null,
  );

  return stored.pullEvents().some((event) => event instanceof ProposalAccepted);
};

const lived = async ({
  opened,
  steps,
}: History): Promise<readonly string[]> => {
  let minute = 0;
  const now = () => new Date(NOW.getTime() + minute * 60_000);
  const starts = (chat: Chat): Chat => {
    minute += 1;

    return chat.assignRun(RunId.of(`run_${minute}`), now());
  };
  let chat = starts(openedAs(opened));

  for (const step of steps) {
    const over = chat.runEnded(present(chat.currentRunId), {
      session: HarnessSession.of('session_1'),
      claimedBy: null,
      lastWordsAt: null,
      endedAt: now(),
    }).chat;

    chat = starts(
      step === 'a person writes'
        ? over.addMessage({
            by: ANN,
            body: ChatMessageBody.of('Hi'),
            at: now(),
          })
        : over.heard({
            task: OTHER,
            body: ChatMessageBody.of('It goes on'),
            wakes: true,
            fromOutside: false,
            at: now(),
          }),
    );
  }

  const run = present(chat.currentRunId);
  const offered = (tool: Tool, readOnly = false): boolean => {
    const declared = partial<DeclaredTool>({ tool, readOnly });

    return chat.toolRefusal(declared) === null && chat.offers(declared);
  };
  const answers = async (
    id: TaskId,
    how: AnswerWay,
    asks = ASKED,
  ): Promise<boolean> => {
    if (!offered(ANSWER_TASK)) {
      return false;
    }

    try {
      await new AnswerTaskTool(
        { find: async () => chat },
        questionsOn(id, asks, now),
      ).call(
        partial<AgentToolContext>({
          runId: run.value,
          agentId: JUNO.value,
          chatId: chat.id.value,
        }),
        { task: id.value, how, words: 'Frankfurt' },
      );

      return true;
    } catch (error) {
      if (error instanceof InvalidToolInputError) {
        return false;
      }

      throw error;
    }
  };
  const pushes = async (owner: Task | null): Promise<boolean> =>
    (await new ChatRunWork(
      partial<LeasedRunFacts>({ runId: run }),
      chat,
      partial<ChatRepository>({}),
      partial<TaskRepository>({ onBranch: async () => owner }),
      defaultBranchIs('main'),
      { now, sleep: async () => {} },
      tracesOver(),
      standInsAmong(() => [chat]),
    ).pushRefusal(WEB, [
      RefUpdate.of({
        ref: 'refs/heads/fix/retries',
        from: '0'.repeat(40),
        to: 'a'.repeat(40),
      }),
    ])) === null;
  const publishes = (): boolean => {
    try {
      return ArtifactPublishing.allowedFor(chat).equals(JUNO);
    } catch (error) {
      if (error instanceof ArtifactNotPublishableError) {
        return false;
      }

      throw error;
    }
  };
  const goes: Record<Deed, boolean> = {
    read: offered(Tool.of('github.read-issue'), true),
    propose: offered(PROPOSE_TASK),
    'answer the task': await answers(ASKING, 'answer'),
    'pass the task on': await answers(ASKING, 'pass-on'),
    'answer its newer question': await answers(ASKING, 'answer', NEWER),
    'pass its newer question on': await answers(ASKING, 'pass-on', NEWER),
    'take the task over': await answers(ASKING, 'take-over'),
    'answer another task': await answers(OTHER, 'answer', NEWER),
    'pass another task on': await answers(OTHER, 'pass-on'),
    'take another task over': await answers(OTHER, 'take-over'),
    'start a task': await startsTask(chat, run, now),
    'write elsewhere': offered(Tool.of('github.create-issue')),
    'open a pull request': offered(OPEN_PULL_REQUEST),
    'push to a new branch': await pushes(null),
    'push to its pull request': await pushes(
      partial<Task>({
        heldFor: () => true,
        pullRequestIn: () =>
          partial<NonNullable<ReturnType<Task['pullRequestIn']>>>({}),
      }),
    ),
    publish: publishes(),
  };

  return DEEDS.filter((deed) => goes[deed]);
};

oracleProperty({
  id: 'agent-chats-only-answer',
  law: {
    statement:
      'When text from outside led an agent to propose a task, the run for a question of that task may by itself only read, propose, and answer or pass on that one task. It starts no task, pushes nothing, also not to a pull request that the agent has open. A thread that is limited because of the main chat may not answer. No thread for a question answers a newer question of the same task. A run for a person who writes in the thread may do all but that, and the next one that nobody asked for is limited again.',
    authority:
      "UnattendedLimit: 'it may also answer or pass on one task: the one that its thread is for.' Chat.answerRefusal: 'Taking a task over would make it the agent’s to answer with all its tools, and only a person decides that. An answer from a question’s thread is for that question, so it must not land on a newer one of the same task.' ChatPush.refusal: 'Each limit stops a push.'",
    limits:
      'One thread with one question, and an agent whose team lets it start tasks. Who decides that a thread opens so is not here, and neither is whether the task takes the answer. Which chats find what is said there is a matter of the database tests.',
  },
  owns: [
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.limit',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.toolRefusal',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.answerRefusal',
    'src/contexts/work/application/services/agent-tools/answer-task.tool.ts#AnswerTaskTool.use',
    'src/contexts/work/application/services/start-agent-tasks.service.ts#StartAgentTasks.start',
  ],
  histories: OPENED.flatMap((opened) =>
    upTo(4).map((steps): History => ({ opened, steps })),
  ),
  label: ({ opened, steps }) =>
    `${opened}; ${steps.join(', ') || 'its first run'}`,
  resolve: (history: History) => history,
  model: owed,
  driver: noting(async (history, observe) => {
    observe('goes', await lived(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'goes',
      'the run does only what it may',
      seen(observations, 'goes'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing goes',
      law: 'the run does only what it may',
      history: { enumerated: 0 },
      corrupt: saying('goes', []),
    },
  ],
});
