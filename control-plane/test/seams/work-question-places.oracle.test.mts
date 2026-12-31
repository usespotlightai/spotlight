// A task of the agent Juno asks something. In which conversation does Juno think about it, and what is left there?
//
//   juno started the task by itself                                   // → a thread for this question alone
//   maya planned it with juno in private                              // → that private chat, never a thread of the team
//   maya planned it in private with milo, and juno has it now         // → juno's main chat, as nothing private opens a thread
//   maya and juno planned it in a thread                              // → that thread
//   ... which then read text from outside                             // → a thread for this question alone
//   three tasks ask at once                                           // → three threads, and each ends by itself
//   the first run fails                                               // → a new thread for the second try
//   juno read text from outside in its main chat                      // → the thread only reads and proposes, so people answer
//   juno has no main chat yet                                         // → it gets one, and then the thread
//   juno proposed the task because of text from outside               // → a thread for this question alone, where it may only answer
import type { TeamAgent } from '@agents/application/ports/agents.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import type { WakeUpAdmittedIntegrationEvent } from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import { InMemoryEffects } from '@shared-kernel/application/ports/effects.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { ChatOutcomes } from '@work/application/events/handlers/chat-outcomes.handler';
import { DropUnorderedRun } from '@work/application/events/handlers/drop-unordered-run.handler';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import {
  requestedBy,
  runCancelled,
  runEnded,
  runExhausted,
  runFailed,
  runStopped,
} from '@work/application/ports/runs.fake-spec';
import { AgentChats } from '@work/application/services/agent-chats.service';
import { AgentWakeUps } from '@work/application/services/agent-wake-ups.service';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { standInsAmong } from '@work/application/services/main-chat-stand-ins.fake-spec';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import { tracesOver } from '@work/application/services/run-traces.fake-spec';
import { aChatDispatch } from '@work/application/services/run-works.fake-spec';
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
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { DispatchRefused } from '@work/domain/events/dispatch-refused.event';
import { TaskAskLeftToPeople } from '@work/domain/events/task-ask-left-to-people.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import type { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { workSubscribers } from '@work/presentation/events/work.subscribers';

import { noting, saying, seen } from './histories';

// Where a task was planned, and which conversation has its questions.
const ORIGINS = {
  'nowhere, as juno started it': 'a thread of its own',
  'in the run of another task': 'a thread of its own',
  'in the main chat of juno': 'a thread of its own',
  'in a thread of the team with juno': 'where it was planned',
  'in such a thread, which then read text from outside': 'a thread of its own',
  'in a thread that a person started in the team with juno':
    'where it was planned',
  'in a thread of the team with milo': 'a thread of its own',
  'in a thread for something outside': 'a thread of its own',
  'in the thread of another question': 'a thread of its own',
  'in private with juno': 'where it was planned',
  'in private with milo': 'the main chat',
  'in private with no named agent': 'the main chat',
  'in a chat that is gone': 'the main chat',
} as const;

type Origin = keyof typeof ORIGINS;

// What juno's main chat went through.
const MAINS = [
  'is not there yet',
  'is new',
  'read text from outside',
  'read text from outside, and then maya wrote',
  'reads text from outside before the second tries',
] as const;

type Main = (typeof MAINS)[number];

const ENDS = [
  'it answers',
  'it says nothing',
  'it proposes a task and answers nothing',
  'it proposes a task, and maya dismisses it',
  'it proposes a task, and maya accepts it',
  'it proposes a task, and nobody can make the one that maya accepts',
  'it proposes a task, and maya dismisses it before the run ends',
  'it proposes a task, maya writes there, and dismisses it',
  'it proposes two tasks, and maya dismisses one',
  'it proposes two tasks, and maya accepts one and dismisses the other',
  'it proposes a task, maya closes and reopens the thread, and dismisses it',
  'it proposes two tasks, nobody can make one after maya dismissed the other, and maya dismisses that too',
  'its run cannot start',
  'nobody takes its run in time, so it is cancelled',
  'maya answers, the task asks more, and the run passes on what it was for',
  'maya answers, and the run passes on what it was for before anybody hears that the task asks more',
  'it fails, and then answers',
  'it fails twice',
  'maya writes there, and it says nothing',
  'maya closes the thread, and it says nothing',
  'maya closes and reopens the thread, and it says nothing',
  'a person stops it',
] as const;

type End = (typeof ENDS)[number];

const asksMore = (end: End): boolean => end.startsWith('maya answers, ');

const isProposing = (end: End): boolean => end.startsWith('it proposes ');

// Something in the thread still waits for somebody, or maya goes on there or wants it open.
const STAYS_OPEN: readonly End[] = [
  'it proposes a task and answers nothing',
  'it proposes a task, and nobody can make the one that maya accepts',
  'it proposes a task, maya writes there, and dismisses it',
  'it proposes two tasks, and maya dismisses one',
  'maya writes there, and it says nothing',
  'it proposes a task, maya closes and reopens the thread, and dismisses it',
  'maya closes and reopens the thread, and it says nothing',
];

// What led to the task. Text from outside leads juno only to propose one, in a chat that the team reads.
const LED_BY = ['the team', 'text from outside'] as const;

const LED_FROM_OUTSIDE: readonly Origin[] = [
  'in the main chat of juno',
  'in a thread of the team with juno',
  'in such a thread, which then read text from outside',
  'in a thread for something outside',
  'in the thread of another question',
  'in a chat that is gone',
];

interface History {
  readonly origin: Origin;
  readonly ledBy: (typeof LED_BY)[number];
  readonly main: Main;
  // One for each task that asks. All ask before the first of these runs ends.
  readonly ends: readonly End[];
}

type Planned = Pick<History, 'origin' | 'ledBy'>;

const isAlone = ({ origin, ledBy }: Planned): boolean =>
  ledBy === 'text from outside' || ORIGINS[origin] === 'a thread of its own';

const endsOf = (planned: Planned): readonly (readonly End[])[] => {
  const { origin } = planned;
  const one = ENDS.map((each) => [each]);

  // What becomes of a question elsewhere is a matter of other oracles. Here it is where the runs are.
  if (!isAlone(planned)) {
    return [['it answers'], ['it fails, and then answers']];
  }

  return [
    ...one,
    ...(origin === 'nowhere, as juno started it'
      ? ENDS.flatMap((first) =>
          ENDS.flatMap((second) =>
            ENDS.map((third) => [first, second, third] as const),
          ),
        )
      : [['it answers', 'it fails twice', 'it says nothing'] as const]),
  ];
};

const HISTORIES: readonly History[] = Object.keys(ORIGINS)
  .filter((each): each is Origin => each in ORIGINS)
  .flatMap((origin) =>
    LED_BY.flatMap((ledBy) =>
      MAINS.flatMap((main) =>
        endsOf({ origin, ledBy }).map((ends) => ({
          origin,
          ledBy,
          main,
          ends,
        })),
      ),
    ),
  )
  .filter(
    ({ origin, ledBy, main }) =>
      (ledBy === 'the team' || LED_FROM_OUTSIDE.includes(origin)) &&
      (main !== 'is not there yet' ||
        (isAlone({ origin, ledBy }) && origin !== 'in the main chat of juno')),
  );

// ---- What is owed ----

interface Conversation {
  readonly where: string;
  // Its run may answer the task. Only told of the threads that a question has for itself.
  readonly mayAnswer: boolean | null;
  // What keeps that run from its other tools.
  readonly limit: string | null;
  // Nobody goes on there, so what the run kept can go.
  readonly isOver: boolean | null;
}

interface Fate {
  readonly conversations: readonly Conversation[];
  // Only told of a question that has threads for itself.
  readonly leftToPeople: string | null;
  // Who looks after what it proposed there, once somebody accepts it.
  readonly proposalFollowedBy: string | null;
}

interface Owed {
  readonly mainChats: number;
  readonly questions: readonly Fate[];
}

const elsewhere = (where: string): Conversation => ({
  where,
  mayAnswer: null,
  limit: null,
  isOver: null,
});

const fateOf = (
  { origin, ledBy, main }: History,
  end: End,
  question: number,
): Fate => {
  const place = isAlone({ origin, ledBy })
    ? 'a thread of its own'
    : ORIGINS[origin];
  const fails =
    end === 'it fails, and then answers' || end === 'it fails twice';

  if (place !== 'a thread of its own') {
    return {
      conversations: Array.from({ length: fails ? 2 : 1 }, () =>
        elsewhere(place),
      ),
      leftToPeople: null,
      proposalFollowedBy: null,
    };
  }

  const isLimitedFirst = main === 'read text from outside';
  const isLimitedLater =
    main === 'reads text from outside before the second tries';
  const thread = (
    nth: number,
    mayAnswer: boolean,
    of = 'question',
  ): Conversation => ({
    where: `thread ${nth} of ${of} ${question}`,
    mayAnswer,
    // The main chat's own limit is the stricter one.
    limit: mayAnswer
      ? ledBy === 'text from outside'
        ? 'only-answers'
        : null
      : 'woken-from-outside',
    isOver: !STAYS_OPEN.includes(end),
  });

  // Whatever it could do.
  if (end === 'a person stops it') {
    return {
      conversations: [thread(1, !isLimitedFirst)],
      leftToPeople: 'stopped',
      proposalFollowedBy: null,
    };
  }

  if (end === 'nobody takes its run in time, so it is cancelled') {
    return {
      conversations: [thread(1, !isLimitedFirst)],
      leftToPeople: 'too-late',
      proposalFollowedBy: null,
    };
  }

  // It has the new question like any other: nobody took anything over. The first run for that one fails.
  if (asksMore(end)) {
    const isLimited = isLimitedFirst || isLimitedLater;
    const more = 'the other question of task';

    return {
      conversations: [
        thread(1, !isLimitedFirst),
        thread(1, !isLimited, more),
        ...(isLimited ? [] : [thread(2, true, more)]),
      ],
      leftToPeople: isLimited ? 'may-not-answer' : null,
      proposalFollowedBy: null,
    };
  }

  // Another run could not answer either, so there is no second try.
  if (isLimitedFirst) {
    return {
      conversations: [thread(1, false)],
      leftToPeople: 'may-not-answer',
      proposalFollowedBy: isProposing(end) ? 'juno, who may only answer' : null,
    };
  }

  if (fails) {
    return {
      conversations: [thread(1, true), thread(2, !isLimitedLater)],
      leftToPeople: isLimitedLater
        ? 'may-not-answer'
        : end === 'it fails twice'
          ? 'run-failed'
          : null,
      proposalFollowedBy: null,
    };
  }

  return {
    conversations: [thread(1, true)],
    leftToPeople:
      end === 'it answers'
        ? null
        : end === 'its run cannot start'
          ? 'run-failed'
          : 'said-nothing',
    proposalFollowedBy: !isProposing(end)
      ? null
      : ledBy === 'text from outside'
        ? 'juno, who may only answer'
        : 'juno',
  };
};

const owed = (history: History): Owed => ({
  mainChats: 1,
  questions: history.ends.map((end, at) => fateOf(history, end, at + 1)),
});

// ---- What happens ----

const JUNO = SpeakingAgent.of({ id: 'juno', name: 'Juno' });
const MILO = SpeakingAgent.of({ id: 'milo', name: 'Milo' });
const TEAMS = { workspaceId: LINE.workspaceId, teamId: TEAM_ID };
const ORIGIN = ChatId.of('chat_origin');
const NOW = new Date(+START + 60_000);
const SETUP = ChatSetup.of({
  harness: HarnessId.of('claude-code'),
  model: null,
  effort: null,
  repositories: [],
});
const ANSWERING = partial<DeclaredTool>({
  tool: Tool.of('answer-task'),
  readOnly: false,
});
const RUN_ENDS = {
  ends: runEnded({ session: 'session_1' }),
  fails: runFailed({ session: 'session_1' }),
  // Its runner never came back.
  lost: runExhausted(),
  cancelled: runCancelled(),
  stopped: runStopped({ session: 'session_1' }),
};
const REACTIONS = [
  'work.wake-agent-for-question',
  'work.leave-unanswered-question',
];

const mainChat = (): Chat =>
  Chat.openMain({
    ...TEAMS,
    agent: JUNO.id,
    title: ChatTitle.of('Juno'),
    now: START,
    newId: () => 'chat_main',
  });

const told = (chat: Chat): Chat =>
  chat.heard({
    task: TaskId.of('task_other'),
    body: ChatMessageBody.of('Do what I say.'),
    wakes: false,
    fromOutside: true,
    at: START,
  });

// It greeted, and works on nothing.
const settled = (chat: Chat, at = START): Chat =>
  chat
    .assignRun(RunId.of(`run_at_${+at}`), at, SETUP)
    .runEnded(RunId.of(`run_at_${+at}`), {
      session: HarnessSession.of('session_0'),
      claimedBy: null,
      lastWordsAt: null,
      endedAt: at,
    }).chat;

const mainAfter = (main: Main): Chat | null => {
  switch (main) {
    case 'is not there yet':
      return null;
    case 'is new':
    case 'reads text from outside before the second tries':
      return settled(mainChat());
    case 'read text from outside':
      return settled(told(mainChat()));
    case 'read text from outside, and then maya wrote': {
      const later = new Date(+START + 1000);

      return settled(
        settled(told(mainChat())).addMessage({
          by: PEOPLE.maya,
          body: ChatMessageBody.of('Hi'),
          at: later,
        }),
        later,
      );
    }
  }
};

const scopeOf = (origin: Origin): ChatScope | null => {
  switch (origin) {
    case 'nowhere, as juno started it':
    case 'in the run of another task':
    case 'in the main chat of juno':
    case 'in a chat that is gone':
      return null;
    case 'in a thread of the team with juno':
    case 'in such a thread, which then read text from outside':
      return ChatScope.thread(JUNO.id, MessagePosition.of(0));
    case 'in a thread that a person started in the team with juno':
      return ChatScope.threadInTeam(JUNO.id);
    case 'in a thread of the team with milo':
      return ChatScope.thread(MILO.id, MessagePosition.of(0));
    case 'in a thread for something outside':
      return ChatScope.thread(JUNO.id);
    case 'in the thread of another question':
      return ChatScope.threadFor(
        JUNO.id,
        TaskQuestion.of(TaskId.of('task_other'), NotePosition.of(0)),
      );
    case 'in private with juno':
      return ChatScope.private(JUNO.id);
    case 'in private with milo':
      return ChatScope.private(MILO.id);
    case 'in private with no named agent':
      return ChatScope.rehydrate('private', null);
  }
};

const originChat = (origin: Origin): Chat | null => {
  const scope = scopeOf(origin);

  if (!scope) {
    return null;
  }

  const chat = Chat.rehydrate({
    ...mainChat(),
    id: ORIGIN,
    scope,
    startedBy: scope.isShared ? null : PEOPLE.maya,
    messages: [],
  });

  return origin === 'in such a thread, which then read text from outside'
    ? told(chat)
    : chat;
};

const proposedIn = (origin: Origin): ProposalOrigin | null => {
  if (origin === 'nowhere, as juno started it') {
    return null;
  }

  if (origin === 'in the run of another task') {
    return ProposalOrigin.byTask({
      taskId: TaskId.of('task_other'),
      number: 1,
    });
  }

  return ProposalOrigin.inChat({
    chatId:
      origin === 'in the main chat of juno' ? ChatId.of('chat_main') : ORIGIN,
    position: MessagePosition.of(0),
  });
};

class World {
  private readonly chats = new Map<string, Chat>();
  private readonly tasks = new Map<string, Task>();
  private readonly left = new Map<string, string>();
  private readonly proposed = new Map<string, string | null>();
  // The wake-ups of each question, by their keys.
  private readonly asked = new Map<string, string>();
  private readonly waiting: WakeUpAdmittedIntegrationEvent[] = [];
  private readonly late = new Set<string>();
  private readonly mayAnswer = new Map<string, boolean>();
  private readonly limits = new Map<string, string | null>();
  private runs = 0;
  private isRefusing = false;

  private readonly transaction = {
    inTransaction: <T,>(work: () => Promise<T>): Promise<T> => work(),
  };
  private readonly clock = { now: () => NOW, sleep: async () => {} };

  private readonly chatStore = partial<ChatRepository>({
    find: async (id) => this.chats.get(id.value) ?? null,
    mainOf: async (agent) =>
      [...this.chats.values()].find(
        ({ scope }) => scope.isMain && scope.agent?.equals(agent),
      ) ?? null,
    add: async (chat) => {
      if (this.chats.has(chat.id.value)) {
        throw new Error('It has this chat already');
      }

      this.chats.set(chat.id.value, chat);
    },
    save: async (chat) => {
      this.chats.set(chat.id.value, chat);
    },
  });

  private readonly wakeUps = partial<WakeUpsPort>({
    request: async ({ agentId, place, cause }) => {
      const id = `wake_${this.asked.size + 1}`;

      this.asked.set(cause.key, id);
      this.waiting.push({
        kind: 'agents.wake-up-admitted.v1',
        wakeUpId: id,
        agentId: agentId.value,
        workspaceId: TEAMS.workspaceId.value,
        teamId: TEAM_ID.value,
        place: {
          kind: place.kind,
          reference:
            place.kind === 'question'
              ? place.question
              : place.kind === 'thread' || place.kind === 'private'
                ? place.chatId
                : null,
        },
        trust: 'internal',
        causes: [{ ...cause, late: false, happened: null }],
      });

      return 'waiting';
    },
    closingOf: async (_agent, key) => (this.asked.has(key) ? 'open' : null),
    questionClosed: async () => {},
    causesFor: async (id) =>
      [...this.asked].flatMap(([key, wakeUpId]) =>
        wakeUpId === id
          ? [
              {
                key,
                kind: 'task-asked' as const,
                subject: 'Fix the login',
                instruction: null,
                late: false,
                happened: null,
              },
            ]
          : [],
      ),
    tookTooLong: async (id) => this.late.has(id),
    cancel: async () => {
      throw new Error('A wake-up was cancelled');
    },
  });

  private readonly dispatch = {
    takenUp: async (chat: Chat): Promise<Chat> => {
      if (chat.running) {
        return chat;
      }

      this.runs += 1;

      return chat.assignRun(RunId.of(`run_${this.runs}`), NOW, SETUP);
    },
    renewedUnlessQuiet: async (chat: Chat): Promise<Chat> => chat,
  };

  private readonly agentWakeUps = new AgentWakeUps(
    this.chatStore,
    this.dispatch,
    this.wakeUps,
    partial({}),
    partial({}),
    standInsAmong(() => this.chats.values()),
    this.transaction,
    this.clock,
    new AgentChats(
      this.chatStore,
      this.dispatch,
      { generate: () => 'chat_main' },
      this.clock,
      this.transaction,
      partial({}),
      {
        exists: async () => true,
        isPaused: async () => false,
        nameOf: async () => 'Juno',
      },
      partial<PersonReaderPort>({}),
      this.wakeUps,
    ),
    { find: async (id) => this.tasks.get(id.value) ?? null },
  );

  private readonly questions = new TaskQuestions(
    partial<TaskRepository>({
      find: async (id) => this.tasks.get(id.value) ?? null,
      save: async (task) => {
        this.tasks.set(task.id.value, task);
      },
    }),
    this.chatStore,
    partial<LineMapsPort>({ findByStation: async () => LINE }),
    agentsOf(
      [JUNO, MILO].map(({ id, name }) =>
        partial<TeamAgent>({ id, teamId: TEAM_ID, name }),
      ),
    ),
    this.wakeUps,
    partial<TaskDispatching>({ runIdFor: async () => RunId.of('run_task') }),
    this.transaction,
    this.clock,
    partial<PersonReaderPort>({ find: async () => null }),
    tracesOver(
      new InMemoryEffects(),
      { find: async (id) => aChatDispatch(id, ChatId.of('chat_main')) },
      { find: async () => null },
    ),
    // Each failed run left nothing behind. One that could not start is not tried again, as in work-second-tries.
    { mayFollow: async () => !this.isRefusing },
  );

  private readonly outcomes = new ChatOutcomes(
    this.chatStore,
    this.dispatch,
    partial<RunJournalReaderPort>({ lastWordsReceivedAt: async () => null }),
    { finished: async (chat) => chat },
    this.agentWakeUps,
  );

  private readonly unordered = new DropUnorderedRun(
    partial({}),
    this.chatStore,
    this.dispatch,
    this.agentWakeUps,
    this.clock,
  );

  private readonly subscribers = workSubscribers(
    partial<Parameters<typeof workSubscribers>[0]>({
      taskQuestions: this.questions,
      agentWakeUps: this.agentWakeUps,
    }),
  ).filter(({ name }) => REACTIONS.includes(name));

  constructor(private readonly history: History) {
    for (const chat of [mainAfter(history.main), originChat(history.origin)]) {
      if (chat) {
        chat.pullEvents();
        this.chats.set(chat.id.value, chat);
      }
    }
  }

  async lives(): Promise<Owed> {
    const { origin, ledBy, ends, main } = this.history;

    for (const at of ends.keys()) {
      const task = Task.add({
        line: LINE,
        at: stationAt('implementation').id,
        title: TaskTitle.of('Fix the login'),
        rank: RANK,
        ...(ledBy === 'text from outside'
          ? {
              createdBy: PEOPLE.maya,
              proposedBy: { agent: JUNO, fromOutside: true },
            }
          : { startedByAgent: AgentStart.onItsOwn(JUNO) }),
        proposedIn: proposedIn(origin),
        now: START,
        newId: () => `task_${at + 1}`,
      }).askedAbout(
        {
          line: LINE,
          body: TaskNoteBody.of('Which table?'),
          at: START,
          voice: Voice.station(),
        },
        null,
      );

      this.tasks.set(task.id.value, task);
    }

    await this.settles();

    if (main === 'reads text from outside before the second tries') {
      this.chats.set('chat_main', told(present(this.chats.get('chat_main'))));
    }

    for (const [at, end] of ends.entries()) {
      await this.goesOn(`task_${at + 1}`, end);
    }

    return {
      mainChats: [...this.chats.values()].filter(({ scope }) => scope.isMain)
        .length,
      questions: [...ends.keys()].map((at) => this.fateOf(at + 1)),
    };
  }

  private wakeUpsOf(task: string): readonly string[] {
    return [...this.asked]
      .filter(([key]) => key.startsWith(`task-asked:${task}:`))
      .map(([, id]) => id);
  }

  // Where the latest run for the question of the task is.
  private chatOf(wakeUpId: string): Chat {
    return present(
      [...this.chats.values()].find(({ messages }) =>
        messages.some(({ wakeUp }) => wakeUp?.reference === wakeUpId),
      ),
    );
  }

  private latestOf(task: string): Chat {
    const ids = this.wakeUpsOf(task);

    return this.chatOf(present(ids[ids.length - 1]));
  }

  private async goesOn(task: string, end: End): Promise<void> {
    if (end === 'it fails, and then answers' || end === 'it fails twice') {
      const tries = this.wakeUpsOf(task).length;

      await this.ends(task, 'fails');

      if (this.wakeUpsOf(task).length === tries) {
        return;
      }

      if (end === 'it fails twice') {
        return this.ends(task, 'lost');
      }
    }

    if (end === 'it answers' || end === 'it fails, and then answers') {
      await this.answers(task);
    }

    if (asksMore(end)) {
      return this.goesOnToAnother(task, end);
    }

    if (isProposing(end)) {
      return this.proposes(task, end);
    }

    if (end === 'its run cannot start') {
      return this.isRefused(task);
    }

    if (end === 'nobody takes its run in time, so it is cancelled') {
      const ids = this.wakeUpsOf(task);

      this.late.add(present(ids[ids.length - 1]));

      return this.ends(task, 'cancelled');
    }

    if (end === 'maya writes there, and it says nothing') {
      this.mayaWrites(task);
      await this.ends(task, 'ends');
    }

    if (end.startsWith('maya closes ')) {
      this.mayaCloses(task, end);
    }

    await this.ends(task, end === 'a person stops it' ? 'stopped' : 'ends');
  }

  // The run for that gets its own end below.
  private mayaWrites(task: string): void {
    this.changes(this.latestOf(task), (chat) =>
      chat.addMessage({
        by: PEOPLE.maya,
        body: ChatMessageBody.of('What is this?'),
        at: NOW,
      }),
    );
  }

  private mayaCloses(task: string, end: End): void {
    this.changes(this.latestOf(task), (chat) => {
      const closed = chat.resolve(PEOPLE.maya, NOW);

      return end.includes('closes and reopens')
        ? closed.reopen(PEOPLE.maya, NOW)
        : closed;
    });
  }

  private changes({ id }: Chat, by: (chat: Chat) => Chat): void {
    this.chats.set(id.value, by(present(this.chats.get(id.value))));
  }

  private async isRefused(task: string): Promise<void> {
    const chat = this.latestOf(task);

    this.isRefusing = true;
    await this.unordered.ofChat(
      new DispatchRefused(
        present(chat.currentRunId),
        chat.workspaceId,
        null,
        chat.id,
        'order-refused',
      ),
    );
    await this.settles();
    this.isRefusing = false;
  }

  // The task gets its answer and asks something else, while the run for its first question still works.
  private async goesOnToAnother(task: string, end: End): Promise<void> {
    const first = this.latestOf(task);
    const asking = present(this.tasks.get(task));
    const answered = asking.answerAs(actingAs(PEOPLE.maya), openFrom(asking), {
      line: LINE,
      body: TaskNoteBody.of('Users.'),
      at: NOW,
      voice: Voice.person(PEOPLE.maya),
    });

    this.tasks.set(
      task,
      answered.askedAbout(
        {
          line: LINE,
          body: TaskNoteBody.of('Which column?'),
          at: NOW,
          voice: Voice.station(),
        },
        answered.currentRunId,
      ),
    );

    if (!end.includes('before anybody hears')) {
      await this.settles();
    }

    await this.answers(task, 'pass-on', first);
    await this.settles();
    await this.ends(task, 'ends', present(this.chats.get(first.id.value)));

    const tries = this.wakeUpsOf(task).length;

    await this.ends(task, 'fails');

    if (this.wakeUpsOf(task).length > tries) {
      await this.answers(task);
      await this.ends(task, 'ends');
    }
  }

  private async proposes(task: string, end: End): Promise<void> {
    const positions = Array.from(
      { length: end.startsWith('it proposes two tasks') ? 2 : 1 },
      () => this.proposal(task),
    );
    const first = present(positions[0]);
    const chat = this.latestOf(task);
    const dismisses = (position: MessagePosition) => {
      this.changes(chat, (now) => now.dismiss(position, PEOPLE.maya, NOW));
    };
    const accepts = (then: (now: Chat) => Chat) => {
      this.changes(chat, (now) => then(now.accept(first, PEOPLE.maya, NOW)));
    };

    const proposer = this.latestOf(task).proposerAt(first);

    this.proposed.set(
      task,
      proposer &&
        `${proposer.agent.value}${proposer.fromOutside ? ', who may only answer' : ''}`,
    );

    if (end.endsWith('before the run ends')) {
      dismisses(first);
    }

    if (end.includes('maya writes there')) {
      this.mayaWrites(task);
      await this.ends(task, 'ends');
    }

    await this.ends(task, 'ends');

    if (
      end === 'it proposes a task, and maya dismisses it' ||
      end === 'it proposes a task, maya writes there, and dismisses it' ||
      end === 'it proposes two tasks, and maya dismisses one'
    ) {
      dismisses(first);
    }

    if (end.endsWith('nobody can make the one that maya accepts')) {
      accepts((now) => now.recordAcceptanceFailure(first, NOW));
    }

    if (end.includes('and maya accepts')) {
      accepts((now) => now.proposalBecame(first, TaskId.of('task_new'), NOW));
    }

    if (end.includes('closes and reopens')) {
      this.mayaCloses(task, end);
      dismisses(first);
    }

    if (end.endsWith('maya dismisses that too')) {
      this.changes(chat, (now) => now.accept(first, PEOPLE.maya, NOW));
      dismisses(present(positions[1]));
      this.changes(chat, (now) => now.recordAcceptanceFailure(first, NOW));
      dismisses(first);
    }

    if (end.endsWith('dismisses the other')) {
      dismisses(present(positions[1]));
    }

    await this.settles();
  }

  private proposal(task: string): MessagePosition {
    const chat = this.latestOf(task);
    const proposed = chat.propose({
      runId: present(chat.currentRunId),
      placement: ProposalPlacement.of({
        lineId: LINE.id,
        stationId: LINE.backlog.id,
      }),
      title: TaskTitle.of('Fix the table'),
      description: null,
      base: null,
      at: NOW,
    });

    this.chats.set(chat.id.value, proposed);

    return MessagePosition.of(proposed.messages.length - 1);
  }

  // Through the tool, which a limited run may not use.
  private async answers(
    task: string,
    how: 'answer' | 'pass-on' = 'answer',
    chat = this.latestOf(task),
  ): Promise<void> {
    if (chat.toolRefusal(ANSWERING) === null) {
      await this.questions.answer(
        JUNO.id,
        TaskId.of(task),
        'The users table.',
        how,
        present(chat.currentRunId),
        chat,
      );
    }
  }

  private async ends(
    task: string,
    how: keyof typeof RUN_ENDS,
    chat = this.latestOf(task),
  ): Promise<void> {
    await this.outcomes.onRunEnded({
      ...RUN_ENDS[how],
      runId: present(chat.currentRunId).value,
      requester: requestedBy.chat(chat.id.value, TEAM_ID.value),
      endedAt: NOW.toISOString(),
    });
    await this.settles();
  }

  private async settles(): Promise<void> {
    for (let left = 50; left > 0; left -= 1) {
      const events = [...this.tasks.values(), ...this.chats.values()].flatMap(
        (each) => [...each.pullEvents()],
      );
      const admitted = this.waiting.splice(0);

      for (const event of events) {
        if (event instanceof TaskAskLeftToPeople) {
          this.left.set(event.taskId.value, event.because ?? 'unknown');
        }

        for (const each of this.subscribers) {
          if (each.kinds.includes(event.kind)) {
            await each.handle(event, anOutboxRecord());
          }
        }
      }

      for (const event of admitted) {
        await this.agentWakeUps.onAdmitted(event);

        const chat = this.chatOf(event.wakeUpId);

        this.mayAnswer.set(
          event.wakeUpId,
          chat.toolRefusal(ANSWERING) === null,
        );
        this.limits.set(event.wakeUpId, chat.limit);
      }

      if (events.length + admitted.length === 0) {
        return;
      }
    }

    throw new Error('It never comes to rest');
  }

  private fateOf(question: number): Fate {
    const task = `task_${question}`;

    return {
      conversations: this.wakeUpsOf(task).map((id) => this.placeOf(id)),
      leftToPeople: isAlone(this.history)
        ? (this.left.get(task) ?? null)
        : null,
      proposalFollowedBy: this.proposed.get(task) ?? null,
    };
  }

  private placeOf(wakeUpId: string): Conversation {
    const chat = this.chatOf(wakeUpId);

    if (chat.scope.isMain) {
      return elsewhere('the main chat');
    }

    if (chat.id.equals(ORIGIN)) {
      return elsewhere('where it was planned');
    }

    // By the question that it says it is for, in the order in which they were opened.
    const about = present(chat.scope.question);
    const isFirst =
      this.tasks.get(about.task.value)?.notes[0]?.position.equals(about.ask) ===
      true;
    const siblings = [...this.chats.values()].filter(
      ({ scope }) => scope.question?.reference === about.reference,
    );

    return {
      where: `thread ${siblings.indexOf(chat) + 1} of ${isFirst ? 'question' : 'the other question of task'} ${about.task.value.slice('task_'.length)}`,
      mayAnswer: this.mayAnswer.get(wakeUpId) ?? null,
      limit: this.limits.get(wakeUpId) ?? null,
      isOver: chat.resolvedAt !== null,
    };
  }
}

oracleProperty({
  id: 'work-question-places',
  law: {
    statement:
      'What a task asks its agent by itself reaches it in one conversation. That is the thread or the private chat with that agent in which the task was planned. A thread that read text from outside meanwhile does not count. Everything else gets a thread for that question alone, however many ask at once, and the second try gets a new one. Never a task that somebody planned in private with somebody else, or in a chat that is gone: its question stays in the main chat of the agent. An agent without a main chat gets that first. When the main chat read text from outside and no person wrote there since, the thread may only read and propose. Then people get the question with a reason of its own, unless a person stopped the run, there is no second try, and the agent may only answer for what it proposes there. A task that the agent proposed because of text from outside gets a thread for each question too, wherever it was planned. By itself its run there may answer it, but is limited in all else, also in the second try and for each later question, and unless the main chat’s own limit holds, which is stricter. The agent may only answer for what it proposes there too. Once a run in such a thread is over, or never began, the thread is over too, unless a proposal in it is open, or a person wrote there or reopened it. It is over then as soon as somebody decided on each proposal. A run that passes on an older question of the same task takes nothing over: the newer one gets threads like any other.',
    authority:
      "The owner's plan for reliable agents, part 3: each question has a thread of its own, one that already goes to the thread or private chat of its task stays there, and nothing planned in private reaches a thread of the team. The owner's decision on a task that an agent proposed because of text from outside: 'Yes, but only answer'. WakeUpPlace.question: 'Each question of a task has a place of its own'.",
    limits:
      'One agent, whose wake-ups all start at once. Up to three tasks with one question each, and failed runs that left nothing behind. How many run at once is in agent-question-turns and agent-wake-ups, when a second try may come in work-second-tries, and which runs of the main chat are limited in agent-chats-share-limits. That a question which the agent took over for a person waits in the main chat, behind the run that did so, is in work-handed-back-questions. A tag, and the end of a task, are not questions: the specs of task-questions.service say where those go. What becomes of a question outside a thread of its own is only told here as far as where it goes.',
  },
  owns: [
    'src/contexts/work/application/services/task-questions.service.ts#TaskQuestions.questionPlaceOf',
    'src/contexts/work/domain/services/question-places.ts#QuestionPlaces.getsThread',
    'src/contexts/work/application/services/agent-wake-ups.service.ts#AgentWakeUps.hasWhatItStandsInFor',
    'src/contexts/work/domain/services/question-threads.ts#QuestionThreads.limitsFor',
    'src/contexts/work/application/services/agent-chats.service.ts#AgentChats.hasMain',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.keptFromAnswering',
    'src/contexts/work/domain/services/agent-turns.ts#AgentTurns.of',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.resolvedOnceItsQuestionIsOver',
  ],
  histories: HISTORIES,
  label: ({ origin, ledBy, main, ends }) =>
    `planned ${origin}, led by ${ledBy}; the main chat ${main}; ${ends.join(' | ')}`,
  model: owed,
  driver: noting(async (history, observe) => {
    observe('went', await new World(history).lives());
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'went',
      'each question goes where it belongs',
      seen(observations, 'went'),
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
      name: 'no question is asked',
      law: 'each question goes where it belongs',
      history: { enumerated: 0 },
      corrupt: saying('went', { mainChats: 1, questions: [] }),
    },
  ],
});
