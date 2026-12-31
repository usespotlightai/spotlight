import { AGENTS_EVENT_MAPPERS } from '@agents/application/integration-events/agents.event-mappers';
// A task asks Juno something, and the question is over for Juno before its turn to answer comes. Work tells Agents of it:
// the services of both are the real ones. Does Juno wake up for exactly the question that it still has?
//
//   maya answers                                         // → for nothing
//   juno passes it on, in another run                    // → for nothing
//   milo takes the task over                             // → for nothing
//   maya answers, the station asks again                 // → for the new question
//   juno passes it on, juno takes it back for maya       // → for the same question again
//   its run began, maya answers                          // → the run goes on
//   its run is ordered and has not begun, maya answers   // → it is withdrawn, and what else waits in the chat gets the next run
//   the news of it comes in the wrong order, twice, or while a server still deals with the one before    // → the same
import type { TeamAgent } from '@agents/application/ports/agents.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { DropUnorderedRun } from '@work/application/events/handlers/drop-unordered-run.handler';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { AgentWakeUps } from '@work/application/services/agent-wake-ups.service';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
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
import { DispatchRefused } from '@work/domain/events/dispatch-refused.event';
import { TaskAskLeftToPeople } from '@work/domain/events/task-ask-left-to-people.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { workSubscribers } from '@work/presentation/events/work.subscribers';

import { AgentWork, JUNO, MINUTE } from './agent-work-in-memory';
import { noting, saying, seen } from './histories';

// ---- What the rule says ----

const STEPS = [
  'maya answers',
  'maya moves the task',
  'juno answers, in another run',
  'juno passes it on, in another run',
  'milo takes the task over',
  'juno takes it back for maya',
  'the 15 minutes pass',
  'the station asks again',
  'maya deletes the task',
] as const;

type Step = (typeof STEPS)[number];

const PLACES = [
  'it waits behind other work',
  'it waits with news of another task, behind other work',
  'its turn has come, and its run is to begin after all that',
  'its turn has come, and its run is to begin after each step',
  'its run has begun',
  'its turn has come in a thread of its own, and its run is to begin after all that',
  'its turn has come in a thread of its own, and its run is to begin after each step',
  'its run has begun in a thread of its own',
] as const;

type Place = (typeof PLACES)[number];

const NEWS = [
  'comes at once',
  'comes twice',
  'comes later',
  'comes later, in the wrong order',
  'comes while a server deals with the one before',
] as const;

type News = (typeof NEWS)[number];

interface Said {
  readonly asks: number;
  readonly isOpen: boolean;
  readonly follower: 'juno' | 'milo';
  // Who has the question that is open, before people do.
  readonly has: 'juno' | 'milo' | null;
  readonly isGone: boolean;
  // Why people got one of them.
  readonly left: readonly string[];
}

const ASKED: Said = {
  asks: 1,
  isOpen: true,
  follower: 'juno',
  has: 'juno',
  isGone: false,
  left: [],
};

const closed = (said: Said): Said => ({ ...said, isOpen: false, has: null });

const toPeople = (said: Said, why: string): Said =>
  said.has ? { ...said, has: null, left: [...said.left, why] } : said;

// Null where the step cannot come then.
const after = (said: Said, step: Step): Said | null => {
  if (said.isGone) {
    return null;
  }

  switch (step) {
    case 'maya answers':
    case 'maya moves the task':
      return said.isOpen ? closed(said) : null;
    case 'juno answers, in another run':
      return said.has === 'juno' ? closed(said) : null;
    case 'juno passes it on, in another run':
      return said.isOpen ? toPeople(said, 'passed-on') : null;
    case 'milo takes the task over':
      return said.isOpen
        ? { ...said, follower: 'milo', has: said.has && 'milo' }
        : null;
    case 'juno takes it back for maya':
      return said.isOpen ? { ...said, follower: 'juno', has: 'juno' } : null;
    case 'the 15 minutes pass':
      return said.has ? toPeople(said, 'too-late') : null;
    case 'the station asks again':
      return said.isOpen
        ? null
        : { ...said, asks: said.asks + 1, isOpen: true, has: said.follower };
    case 'maya deletes the task':
      return { ...closed(said), isGone: true };
  }
};

const walked = (steps: readonly Step[]): Said =>
  steps.reduce<Said>((said, step) => after(said, step) ?? said, ASKED);

const walks = (said: Said, most: number): (readonly Step[])[] =>
  most === 0
    ? [[]]
    : [
        [],
        ...STEPS.flatMap((step) => {
          const next = after(said, step);

          return next
            ? walks(next, most - 1).map((rest) => [step, ...rest])
            : [];
        }),
      ];

interface History {
  readonly place: Place;
  readonly steps: readonly Step[];
  readonly news: News;
}

// A run that begins before the news of a step comes has the question that was closed. So where it is to begin after each
// step, the news comes at once.
const canCome = (place: Place, news: News): boolean =>
  !place.endsWith('after each step') ||
  news === 'comes at once' ||
  news === 'comes twice';

const HISTORIES: readonly History[] = PLACES.flatMap((place) =>
  walks(ASKED, 4).flatMap((steps) =>
    NEWS.filter((news) => canCome(place, news)).map((news) => ({
      place,
      steps,
      news,
    })),
  ),
);

interface Expected {
  // Which of the questions of the task it still wakes up for, by their number.
  readonly wakesFor: readonly number[];
  readonly newsWaits: boolean;
  // Which of them the run in its chat is for.
  readonly runsFor: readonly number[];
  // Something waits in its chat, and no run is there that would take it up.
  readonly isStuck: boolean;
  // Threads for a question that are still open, though no run is there and none is to come.
  readonly openForNothing: number;
  readonly left: readonly string[];
}

// The questions that get a run: those that juno still has when a run can begin. They keep that run. In a chat that they
// share only the first of them gets one here, as that run goes on.
const begunFor = (place: Place, steps: readonly Step[]): readonly number[] => {
  const has = (many: number): number | null => {
    const said = walked(steps.slice(0, many));

    return said.has === 'juno' ? said.asks : null;
  };
  const had = (many: readonly number[]): readonly number[] => [
    ...new Set(many.flatMap((each) => has(each) ?? [])),
  ];
  const eachStep = steps.length > 0 ? steps.map((_, at) => at + 1) : [0];

  switch (place) {
    case 'it waits behind other work':
    case 'it waits with news of another task, behind other work':
      return [];
    case 'its run has begun':
    case 'its run has begun in a thread of its own':
      return [1];
    case 'its turn has come, and its run is to begin after all that':
    case 'its turn has come in a thread of its own, and its run is to begin after all that':
      return had([steps.length]);
    case 'its turn has come, and its run is to begin after each step':
      return had(eachStep).slice(0, 1);
    case 'its turn has come in a thread of its own, and its run is to begin after each step':
      return had(eachStep);
  }
};

const expectedOf = ({ place, steps }: History): Expected => {
  const { asks, has, left } = walked(steps);
  const begun = begunFor(place, steps);

  return {
    // It had a run for that one, so that one does not wake it again.
    wakesFor: has === 'juno' && !begun.includes(asks) ? [asks] : [],
    newsWaits:
      place === 'it waits with news of another task, behind other work',
    runsFor: begun,
    isStuck: false,
    openForNothing: 0,
    left,
  };
};

// ---- Work and Agents ----

const SPEAKING = {
  juno: SpeakingAgent.of({ id: JUNO.value, name: 'Juno' }),
  milo: SpeakingAgent.of({ id: 'agent_milo', name: 'Milo' }),
};

const SETUP = ChatSetup.of({
  harness: HarnessId.of('claude-code'),
  model: null,
  effort: null,
  repositories: [],
});

const NEVER_HEARD = 'what it waits for is no question of the task';

type Subscriber = ReturnType<typeof workSubscribers>[number];

interface Delivery {
  readonly subscriber: Subscriber;
  readonly event: DomainEvent;
}

class Working {
  readonly left: string[] = [];

  /** Called before each step that another server could come between. */
  between: () => Promise<void> = async () => {};

  private readonly agents = new AgentWork(START, 50);

  private readonly asks: string[] = [];

  private readonly due: Delivery[] = [];

  private isDeleted = false;

  private task = Task.add({
    // Somebody planned it in private with somebody else, as far as anybody can tell now. So it asks in the main chat.
    proposedIn: this.isInThreads
      ? null
      : ProposalOrigin.inChat({
          chatId: ChatId.of('chat_gone'),
          position: MessagePosition.of(0),
        }),
    line: LINE,
    at: stationAt('implementation').id,
    title: TaskTitle.of('Fix the login'),
    rank: RANK,
    startedByAgent: AgentStart.onItsOwn(SPEAKING.juno),
    now: START,
    newId: () => 'task_1',
  });

  private readonly tasks = partial<TaskRepository>({
    find: async () => {
      await this.between();

      return this.isDeleted ? null : this.task;
    },
    save: async (task) => {
      this.keeps(task);
    },
    withAgentAnswerDueBefore: async (at) =>
      this.task.firstResponder?.isOver(at)
        ? [{ id: this.task.id, workspaceId: this.task.workspaceId }]
        : [],
  });

  private readonly wakeUps = partial<WakeUpsPort>({
    request: async (request) => {
      await this.between();

      // Milo is another agent, with wake-ups of its own.
      return request.agentId.equals(JUNO)
        ? this.agents.wakes(request)
        : 'waiting';
    },
    questionClosed: async ({ agentId, key }) => {
      await this.between();

      if (agentId.equals(JUNO)) {
        await this.agents.closes(key);
      }
    },
    start: (id, runId) => this.agents.starts(id, runId.value),
    ended: (runId) => this.agents.ends(runId.value),
    cancel: (id) => this.agents.drops(id),
    causesFor: (id, runId) => this.agents.isFor(id, runId),
    closingOf: (agentId, key) => this.agents.closingOf(agentId, key),
    // Nothing takes too long here.
    tookTooLong: async () => false,
  });

  // It has introduced itself.
  private readonly main = Chat.openMain({
    workspaceId: LINE.workspaceId,
    teamId: TEAM_ID,
    agent: JUNO,
    title: ChatTitle.of('Juno'),
    now: START,
    newId: () => 'chat_1',
  })
    .assignRun(RunId.of('run_0'), START, SETUP)
    .runEnded(RunId.of('run_0'), {
      session: HarnessSession.of('session_0'),
      claimedBy: null,
      lastWordsAt: null,
      endedAt: START,
    }).chat;

  private readonly places = new Map([[this.main.id.value, this.main]]);

  private runs = 0;

  private readonly chats = partial<ChatRepository>({
    find: async (id) => this.places.get(id.value) ?? null,
    mainOf: async () => this.places.get(this.main.id.value) ?? null,
    add: async (chat) => {
      if (this.places.has(chat.id.value)) {
        throw new Error('It has this chat already');
      }

      this.keepsChat(chat);
    },
    save: async (chat) => {
      this.keepsChat(chat);
    },
  });

  private readonly dispatch = {
    takenUp: async (chat: Chat): Promise<Chat> => {
      this.runs += 1;

      return chat.assignRun(
        RunId.of(`run_${this.runs}`),
        this.agents.now,
        SETUP,
      );
    },
  };

  private readonly agentWakeUps = new AgentWakeUps(
    this.chats,
    this.dispatch,
    this.wakeUps,
    partial({}),
    partial({}),
    standInsAmong(() => this.places.values()),
    { inTransaction: (work) => work() },
    { now: () => this.agents.now, sleep: async () => {} },
    { hasMain: async () => true },
    this.tasks,
  );

  private readonly unordered = new DropUnorderedRun(
    this.tasks,
    this.chats,
    this.dispatch,
    this.agentWakeUps,
    { now: () => this.agents.now, sleep: async () => {} },
  );

  private readonly questions = new TaskQuestions(
    this.tasks,
    this.chats,
    partial<LineMapsPort>({ findByStation: async () => LINE }),
    agentsOf([partial<TeamAgent>({ id: JUNO, teamId: TEAM_ID, name: 'Juno' })]),
    this.wakeUps,
    partial<TaskDispatching>({ runIdFor: async () => RunId.of('run_task') }),
    { inTransaction: (work) => work() },
    { now: () => this.agents.now, sleep: async () => {} },
    partial<PersonReaderPort>({ find: async () => null }),
    { markReply: async () => {} },
    { mayFollow: async () => false },
  );

  private readonly subscribers = workSubscribers(
    partial<Parameters<typeof workSubscribers>[0]>({
      taskQuestions: this.questions,
      agentWakeUps: this.agentWakeUps,
    }),
  ).filter(({ name }) =>
    [
      'work.wake-agent-for-question',
      'work.let-agent-sleep-for-closed-question',
      'work.leave-question-of-lost-wake-up',
      'work.wake-agent',
      'work.drop-wake-up-that-is-over',
      'work.tell-agent-how-wake-up-ended',
      'work.leave-unanswered-question',
    ].includes(name),
  );

  constructor(private readonly isInThreads: boolean) {
    // Each event of Agents becomes one that Work hears.
    this.agents.telling = (event) => {
      const mapper = AGENTS_EVENT_MAPPERS.find(
        ({ from }) => from === event.kind,
      );
      const told = mapper?.map(event, this.agents.now);

      if (told) {
        this.publishes(told);
      }
    };
  }

  async asksIn(place: Place): Promise<void> {
    if (place.includes('behind other work')) {
      await this.wakes('other work');
      await this.begins();
    }

    if (place.includes('with news')) {
      await this.wakes('news');
    }

    // Before the question, so that milo gets no time of its own for it when it takes the task over.
    this.keeps(
      this.task.tagAgents(
        [SPEAKING.milo],
        this.said('Look at it too.', Voice.person(PEOPLE.maya)),
        actingAs(PEOPLE.maya),
        TEAM,
      ),
    );
    await this.happens('the station asks again');
    await this.delivers();

    if (place.startsWith('its run has begun')) {
      await this.begins();
    }
  }

  /** The server enqueues each run that a chat ordered. One whose wake-up is over is withdrawn, and the chat goes on. */
  async begins(): Promise<void> {
    for (let left = 20; left > 0; left -= 1) {
      const chat = [...this.places.values()].find(
        ({ currentRunId }) =>
          currentRunId && !this.agents.lifeOf(currentRunId.value).started,
      );
      const run = chat?.currentRunId;

      if (!run) {
        return;
      }

      if (await this.agentWakeUps.starting(chat, run)) {
        this.agents.runIs(run.value, { started: true, ended: false });
      } else {
        await this.unordered.ofChat(
          new DispatchRefused(
            run,
            chat.workspaceId,
            null,
            chat.id,
            'withdrawn',
          ),
        );
      }

      await this.delivers();
    }

    throw new Error('It never comes to rest.');
  }

  async happens(step: Step): Promise<void> {
    const { task, agents } = this;

    agents.now = new Date(+agents.now + 1);

    const byMaya = this.said('Users.', Voice.person(PEOPLE.maya));
    const by = (agent: keyof typeof SPEAKING) =>
      this.said('Users.', Voice.agent(SPEAKING[agent]));
    const tagging = (agent: keyof typeof SPEAKING) =>
      task.tagAgents([SPEAKING[agent]], byMaya, actingAs(PEOPLE.maya), TEAM);

    switch (step) {
      case 'maya answers':
        this.keeps(
          task.answerAs(actingAs(PEOPLE.maya), openFrom(task), byMaya),
        );
        return;
      case 'maya moves the task':
        this.keeps(
          task.moveTo(LINE, this.elsewhere, RANK, byMaya, {
            mover: PEOPLE.maya,
            reason: null,
          }),
        );
        return;
      case 'juno answers, in another run':
        this.keeps(task.answeredByAgent(by('juno')));
        return;
      case 'juno passes it on, in another run':
        this.keeps(
          (task.follower?.equals(SPEAKING.juno)
            ? task
            : tagging('juno')
          ).passedToPeople(by('juno')),
        );
        return;
      case 'milo takes the task over':
        this.keeps(task.takenOver(by('milo')));
        return;
      case 'juno takes it back for maya':
        this.keeps(tagging('juno').takenOver(by('juno')));
        return;
      case 'the 15 minutes pass':
        agents.now = new Date(+agents.now + 16 * MINUTE);
        await this.questions.leaveOverdue();
        return;
      case 'the station asks again': {
        const asked = task.askedAbout(
          this.said('Which table?', Voice.station()),
          null,
        );

        this.asks.push(
          `task-asked:${task.id.value}:${asked.openAsk?.position.value}`,
        );
        this.keeps(asked);
        return;
      }
      case 'maya deletes the task':
        this.keeps(task.deleted(LINE, agents.now, PEOPLE.maya));
        this.isDeleted = true;
    }
  }

  /** What the outbox still has, and what follows from it. */
  async delivers(
    how: { times?: number; reversed?: boolean } = {},
  ): Promise<void> {
    for (let left = 200; left > 0; left -= 1) {
      await this.agents.delivered();

      const next = how.reversed ? this.due.pop() : this.due.shift();

      if (!next) {
        return;
      }

      for (let done = 0; done < (how.times ?? 1); done += 1) {
        await next.subscriber.handle(next.event, anOutboxRecord());
      }
    }

    throw new Error('It never comes to rest.');
  }

  get outcome(): Expected {
    const causes = this.agents.wakeUps
      .filter((each) => ['waiting', 'admitted'].includes(each.state))
      .flatMap((each) => each.causes.map(({ key }) => key));
    const numberOf = (key: string): number => {
      const at = this.asks.indexOf(key);

      if (at < 0) {
        throw new Error(NEVER_HEARD);
      }

      return at + 1;
    };

    return {
      wakesFor: causes.filter((key) => key !== 'news').map(numberOf),
      newsWaits: causes.includes('news'),
      runsFor: this.agents.wakeUps
        .filter(
          (each) =>
            each.state === 'started' &&
            each.runId &&
            this.isRunning(each.runId),
        )
        .flatMap((each) => each.causes.map(({ key }) => key))
        .filter((key) => key !== 'other work' && key !== 'news')
        .map(numberOf),
      isStuck: [...this.places.values()].some(
        ({ wantsFollowUp }) => wantsFollowUp,
      ),
      openForNothing: [...this.places.values()].filter(
        ({ scope, currentRunId, resolvedAt }) =>
          scope.question && !currentRunId && !resolvedAt,
      ).length,
      left: this.left,
    };
  }

  private get elsewhere() {
    const at = stationAt('implementation').id;

    return this.task.stationId.equals(at) ? LINE.backlog.id : at;
  }

  private said(words: string, voice: Voice) {
    return {
      line: LINE,
      body: TaskNoteBody.of(words),
      at: this.agents.now,
      voice,
    };
  }

  private isRunning(runId: RunId): boolean {
    return [...this.places.values()].some((each) => each.hasCurrentRun(runId));
  }

  private keepsChat(chat: Chat): void {
    this.places.set(chat.id.value, chat);

    for (const event of chat.pullEvents()) {
      this.publishes(event);
    }
  }

  private keeps(task: Task): void {
    this.task = task;

    for (const event of task.pullEvents()) {
      if (event instanceof TaskAskLeftToPeople) {
        this.left.push(event.because ?? 'unknown');
      }

      this.publishes(event);
    }
  }

  private publishes(event: DomainEvent): void {
    this.due.push(
      ...this.subscribers
        .filter((each) => each.kinds.includes(event.kind))
        .map((subscriber) => ({ subscriber, event })),
    );
  }

  private async wakes(key: string): Promise<void> {
    await this.agents.wakes({
      agentId: JUNO,
      place: { kind: 'main' },
      cause: { kind: 'task-ended', key, subject: key, instruction: null },
    });
    await this.delivers();
  }
}

const happens = async (
  working: Working,
  steps: readonly Step[],
): Promise<void> => {
  for (const step of steps) {
    await working.happens(step);
    await working.delivers();
  }
};

const comesToRest = async (working: Working, place: Place): Promise<void> => {
  if (place.startsWith('its turn has come')) {
    await working.begins();
  }
};

// Once for each moment at which the last step could come between.
const meanwhile = async ({
  place,
  steps,
}: History): Promise<readonly Expected[]> => {
  const before = steps.slice(0, -1);
  const last = steps.slice(-1);
  const all: Expected[] = [];

  for (let at = 1; ; at += 1) {
    const working = new Working(place.includes('in a thread of its own'));
    let moments = 0;

    await working.asksIn(place);

    for (const step of before) {
      await working.happens(step);
    }

    working.between = async () => {
      moments += 1;

      if (moments === at) {
        working.between = async () => {};
        await happens(working, last);
      }
    };
    await working.delivers();
    working.between = async () => {};

    if (moments < at) {
      await happens(working, last);
    }

    await comesToRest(working, place);
    all.push(working.outcome);

    if (moments < at) {
      return all;
    }
  }
};

const cameTo = async (history: History): Promise<readonly Expected[]> => {
  const { place, steps, news } = history;

  if (news === 'comes while a server deals with the one before') {
    return meanwhile(history);
  }

  const working = new Working(place.includes('in a thread of its own'));

  await working.asksIn(place);

  for (const step of steps) {
    await working.happens(step);

    if (!news.startsWith('comes later')) {
      await working.delivers({ times: news === 'comes twice' ? 2 : 1 });
    }

    if (place.endsWith('after each step')) {
      await working.begins();
    }
  }

  await working.delivers({ reversed: news.endsWith('in the wrong order') });
  await comesToRest(working, place);

  return [working.outcome];
};

const RULE = 'it wakes up for the question that it still has, and for no other';

oracleProperty({
  id: 'work-closed-questions',
  law: {
    statement:
      'An agent whose turn has not begun wakes up for a question of a task exactly as long as it has that question before people do. When a person answers it, moves the task or deletes it, when the agent answers it or passes it on in another run, when another agent takes the task over, and when the 15 minutes are over, it no longer wakes up for it. A new question of the task, and the same question when the agent gets it again, wake it as before. A run that has begun goes on, and other work in the same wake-up stays. One that its chat ordered for a closed question, and that has not begun, is withdrawn, and what waits in the chat behind it gets the next run. This holds in whatever order the news of it comes, when it comes twice, and when the task changes while a server deals with the change before. A thread for a question that is closed before its run began is over with it. It adds no reason why people got the question, and changes none.',
    authority:
      'The owner’s plan for reliable agents, section 3, of 2026-12-29: when Work hears that the wake-up may go, it is cancelled if people already have the question. The coordinator, on its review of that part: a withdrawn run is followed up when something waits, and the report on a run never touches a question that the agent has again. Part 9 of the same plan: each question has exactly one outcome.',
    limits:
      'One task that juno started, whose questions are all in its main chat or each in a thread of its own, and up to four things that happen to it. Which agent has a question is taken from a short form of the rule that work-agents-answers checks in full. The other server does all of its part between two calls of the first, and never as a run begins. What a person writes in the chat behind a withdrawn run is that of work-late-run-messages. Milo gets the task without a wake-up of its own here. Once a run had a question, the same question does not wake the agent again, as before.',
  },
  owns: [
    'src/contexts/work/application/services/task-questions.service.ts#TaskQuestions.onAsked',
    'src/contexts/work/application/services/task-questions.service.ts#TaskQuestions.onOver',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.isWith',
    'src/contexts/agents/application/services/agent-wake-ups.service.ts#AgentWakeUps.questionClosed',
    'src/contexts/agents/application/services/agent-wake-ups.service.ts#AgentWakeUps.causesFor',
    'src/contexts/work/application/services/agent-wake-ups.service.ts#AgentWakeUps.starting',
    'src/contexts/work/application/services/agent-wake-ups.service.ts#AgentWakeUps.wakeUpOf',
  ],
  histories: HISTORIES,
  label: ({ place, steps, news }) =>
    `${place}; ${steps.join(', ') || 'nothing happens'}; the news ${news}`,
  resolve: (history: History) => history,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    const expected = JSON.stringify(expectedOf(history));

    observe(
      'others',
      (await cameTo(history)).filter(
        (each) => JSON.stringify(each) !== expected,
      ),
    );
  }),
  check: (_history, observations): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('others', RULE, seen(observations, 'others'), []) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it wakes up for a question that maya answered',
      law: RULE,
      history: { enumerated: 0 },
      corrupt: saying('others', [
        {
          wakesFor: [1],
          newsWaits: false,
          runsFor: [],
          isStuck: false,
          openForNothing: 0,
          left: [],
        },
      ]),
    },
  ],
});
