// Text from outside led an agent to propose a task, and somebody accepted it. The task asks something in a thread.
//
//   the agent answers it, or passes it on                 // → goes
//   it answers another task, or takes this one over       // → no
//   the task asks a newer question by now                 // → no answer from here, in any thread for a question
//   it passes on the older one then                       // → people read its words, and it keeps the newer one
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
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { GoalProgressPort } from '@work/application/ports/goal-progress.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { AgentToolContext } from '@work/application/services/agent-tools/agent-tool';
import { AnswerTaskTool } from '@work/application/services/agent-tools/answer-task.tool';
import type { AttachmentCopies } from '@work/application/services/attachment-copies';
import { ChatRunWork } from '@work/application/services/chat-run-work';
import { ChatTaskProposer } from '@work/application/services/chat-task-proposer';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { NO_FOLLOWED_TASKS } from '@work/application/services/followed-tasks.fake-spec';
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
import {
  actingAs,
  PEOPLE,
  RANK,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { ProposalAccepted } from '@work/domain/events/proposal-accepted.event';
import { TaskAskLeftToPeople } from '@work/domain/events/task-ask-left-to-people.event';
import { ArtifactNotPublishableError } from '@work/domain/exceptions/artifact-not-publishable.error';
import { InvalidToolInputError } from '@work/domain/exceptions/invalid-tool-input.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { GoalRepository } from '@work/domain/repositories/goal.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { ArtifactPublishing } from '@work/domain/services/artifact-publishing';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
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
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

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

const mayDo = ({ opened, steps }: History): readonly Deed[] =>
  steps[steps.length - 1] === 'a person writes' ? ALL : ALONE[opened];

// Who has the question of the task then, whether people read the words, and why the agent lost it.
const REFUSED = 'juno has it, nobody reads it';
const ANSWERED = 'nobody has it, people read it';
const PASSED_ON = 'people have it, people read it: passed-on';
const KEPT = 'juno has it, people read it';

const AFTER = {
  'answer the task': ANSWERED,
  'pass the task on': PASSED_ON,
  'answer its newer question': ANSWERED,
  'pass its newer question on': KEPT,
  'take the task over': KEPT,
  'answer another task': ANSWERED,
  'pass another task on': PASSED_ON,
  'take another task over': KEPT,
} as const satisfies Partial<Record<Deed, string>>;

type Said = keyof typeof AFTER;

const SAID = DEEDS.filter((deed): deed is Said => deed in AFTER);

interface Owed {
  readonly goes: readonly Deed[];
  readonly afterwards: readonly string[];
}

const owed = (history: History): Owed => {
  const goes = mayDo(history);

  return {
    goes,
    afterwards: SAID.map(
      (deed) => `${deed}: ${goes.includes(deed) ? AFTER[deed] : REFUSED}`,
    ),
  };
};

// ---- What it does ----

const JUNO = AgentId.of('juno');
const ASKING = TaskId.of('task_asking');
const OTHER = TaskId.of('task_other');
const ASKED = NotePosition.of(0);
const LINE = deliveryLineOf({
  workspaceId: WORKSPACE,
  teamId: TEAM,
  harness: HarnessId.of('dev'),
  newId: () => randomUUID(),
});
const SPEAKING = SpeakingAgent.of({ id: JUNO.value, name: 'Juno' });
const WORDS = 'Take the cheapest one.';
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

// Juno started it, so its questions go to Juno first. Maya answered the first one, and now it asks another one.
const asking = (id: TaskId, isNewer: boolean, at: Date): Task => {
  const said = (words: string, voice: Voice) => ({
    line: LINE,
    body: TaskNoteBody.of(words),
    at,
    voice,
  });
  const first = Task.add({
    line: LINE,
    at: present(LINE.stationKeyed(StationKey.of('implementation'))).id,
    title: TaskTitle.of('Pick a region'),
    rank: RANK,
    startedByAgent: AgentStart.onItsOwn(SPEAKING),
    now: at,
    newId: () => id.value,
  }).askedAbout(said('Which region?', Voice.station()), null);
  const task = isNewer
    ? first
        .answerAs(
          actingAs(PEOPLE.maya),
          ASKED,
          said('Frankfurt.', Voice.person(PEOPLE.maya)),
        )
        .askedAbout(said('Which size?', Voice.station()), null)
    : first;

  task.pullEvents();

  return task;
};

const questionsOn = (
  tasks: Pick<TaskRepository, 'find' | 'save'>,
  now: () => Date,
): TaskQuestions =>
  new TaskQuestions(
    partial<TaskRepository>(tasks),
    partial<ChatRepository>({}),
    partial<LineMapsPort>({ findByStation: async () => LINE }),
    agentsOf([TEAM_AGENT]),
    partial<WakeUpsPort>({}),
    partial<TaskDispatching>({ runIdFor: async () => RunId.of('run_task') }),
    { inTransaction: (work) => work() },
    { now, sleep: async () => {} },
    partial<PersonReaderPort>({}),
    { markReply: async () => {} },
    { mayFollow: async () => false },
  );

const afterwards = (task: Task, now: Date): string => {
  const why = task
    .pullEvents()
    .flatMap((event) =>
      event instanceof TaskAskLeftToPeople ? [`: ${event.because}`] : [],
    );
  const has = !task.waitsOnAQuestion
    ? 'nobody has it'
    : task.firstResponder?.is(JUNO) && task.answerDenied(JUNO, now) === null
      ? 'juno has it'
      : 'people have it';
  const isRead = task.notes.some(({ body }) => body.value === WORDS);

  return `${has}, ${isRead ? 'people read' : 'nobody reads'} it${why.join('')}`;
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
    partial<GoalRepository>({}),
    partial<GoalProgressPort>({}),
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

const lived = async ({ opened, steps }: History): Promise<Owed> => {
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
    isNewer = false,
  ): Promise<{ readonly goes: boolean; readonly afterwards: string }> => {
    let task = asking(id, isNewer, now());
    const done = (goes: boolean) => ({
      goes,
      afterwards: afterwards(task, now()),
    });

    if (!offered(ANSWER_TASK)) {
      return done(false);
    }

    try {
      await new AnswerTaskTool(
        { find: async () => chat },
        questionsOn(
          {
            find: async () => task,
            save: async (saved) => {
              task = saved;
            },
          },
          now,
        ),
        NO_FOLLOWED_TASKS,
      ).call(
        partial<AgentToolContext>({
          runId: run.value,
          agentId: JUNO.value,
          chatId: chat.id.value,
        }),
        { task: id.value, how, words: WORDS },
      );

      return done(true);
    } catch (error) {
      if (error instanceof InvalidToolInputError) {
        return done(false);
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
  const said: Record<Said, Awaited<ReturnType<typeof answers>>> = {
    'answer the task': await answers(ASKING, 'answer'),
    'pass the task on': await answers(ASKING, 'pass-on'),
    'answer its newer question': await answers(ASKING, 'answer', true),
    'pass its newer question on': await answers(ASKING, 'pass-on', true),
    'take the task over': await answers(ASKING, 'take-over'),
    'answer another task': await answers(OTHER, 'answer', true),
    'pass another task on': await answers(OTHER, 'pass-on', true),
    'take another task over': await answers(OTHER, 'take-over', true),
  };
  const goes: Record<Deed, boolean> = {
    read: offered(Tool.of('github.read-issue'), true),
    propose: offered(PROPOSE_TASK),
    'answer the task': said['answer the task'].goes,
    'pass the task on': said['pass the task on'].goes,
    'answer its newer question': said['answer its newer question'].goes,
    'pass its newer question on': said['pass its newer question on'].goes,
    'take the task over': said['take the task over'].goes,
    'answer another task': said['answer another task'].goes,
    'pass another task on': said['pass another task on'].goes,
    'take another task over': said['take another task over'].goes,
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

  return {
    goes: DEEDS.filter((deed) => goes[deed]),
    afterwards: SAID.map((deed) => `${deed}: ${said[deed].afterwards}`),
  };
};

const HAS = 'a question has the one that it should have afterwards';

oracleProperty({
  id: 'agent-chats-only-answer',
  law: {
    statement:
      'When text from outside led an agent to propose a task, the run for a question of that task may by itself only read, propose, and answer or pass on that one task. It starts no task, pushes nothing, also not to a pull request that the agent has open. A thread that is limited because of the main chat may not answer. No thread for a question answers a newer question of the same task. When the agent passes the older one on there, people read its words, and the agent keeps the newer question and its turn to answer it. A run for a person who writes in the thread may do all but that, and the next one that nobody asked for is limited again.',
    authority:
      "UnattendedLimit: 'it may also answer or pass on one task: the one that its thread is for.' Chat.answerRefusal: 'Taking a task over would make it the agent’s to answer with all its tools, and only a person decides that. An answer from a question’s thread is for that question, so it must not land on a newer one of the same task.' Task.passedToPeople: 'A question leaves the agent only if it is that one, so words on an older one take nothing from anybody.' ChatPush.refusal: 'Each limit stops a push.'",
    limits:
      'One thread with one question, and an agent whose team lets it start tasks. Who decides that a thread opens so is not here. The tasks are ones that the agent started, whose questions it may answer. Which chats find what is said there is a matter of the database tests.',
  },
  owns: [
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.limit',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.toolRefusal',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.answerRefusal',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.questionOf',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.passedToPeople',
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
    const { goes, afterwards: left } = await lived(history);

    observe('goes', goes);
    observe('afterwards', left);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'goes',
      'the run does only what it may',
      seen(observations, 'goes'),
      expected.goes,
    ) ??
    differs(
      'afterwards',
      HAS,
      seen(observations, 'afterwards'),
      expected.afterwards,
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
    {
      name: 'nobody knows who has the question',
      law: HAS,
      history: { enumerated: 0 },
      corrupt: saying('afterwards', []),
    },
  ],
});
