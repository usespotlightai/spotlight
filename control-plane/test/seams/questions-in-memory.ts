// Work and Agents together, for the questions that a task has for its agent Juno.
import { AGENTS_EVENT_MAPPERS } from '@agents/application/integration-events/agents.event-mappers';
import type { TeamAgent } from '@agents/application/ports/agents.port';
import type {
  WakeUpRequest,
  WakeUpsPort,
} from '@agents/application/ports/wake-ups.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import type {
  RunFacts,
  RunFactsPort,
} from '@runs/application/ports/run-facts.port';
import type { RunEndedIntegrationEvent } from '@shared-kernel/application/integration-events/run-ended.integration-event';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import { InMemoryEffects } from '@shared-kernel/application/ports/effects.fake-spec';
import type { Effect } from '@shared-kernel/application/ports/effects.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { ChatOutcomes } from '@work/application/events/handlers/chat-outcomes.handler';
import { DropUnorderedRun } from '@work/application/events/handlers/drop-unordered-run.handler';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import {
  requestedBy,
  runEnded,
  runExhausted,
  runFailed,
  runStopped,
  runUnprovisioned,
} from '@work/application/ports/runs.fake-spec';
import { AgentWakeUps } from '@work/application/services/agent-wake-ups.service';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { standInsAmong } from '@work/application/services/main-chat-stand-ins.fake-spec';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import { RunEffectScopes } from '@work/application/services/run-effect-scopes';
import { tracesOver } from '@work/application/services/run-traces.fake-spec';
import { aChatDispatch } from '@work/application/services/run-works.fake-spec';
import { SecondTries } from '@work/application/services/second-tries.service';
import {
  type AnswerWay,
  TaskQuestions,
} from '@work/application/services/task-questions.service';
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
import { type NewNote, Task } from '@work/domain/aggregates/task.aggregate';
import { DispatchRefused } from '@work/domain/events/dispatch-refused.event';
import { TaskAskLeftToPeople } from '@work/domain/events/task-ask-left-to-people.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { workSubscribers } from '@work/presentation/events/work.subscribers';

import { AgentWork, JUNO as JUNO_ID, MINUTE } from './agent-work-in-memory';

export const LAST_CHANCE = 10 * MINUTE;

// How a run goes that does not answer. Why people get the question then, and whether another run could go better.
export const ENDS = {
  'it fails, and keeps its session': { why: 'run-failed', again: true },
  'it fails, and loses its session': { why: 'run-failed', again: true },
  'its runners are lost': { why: 'run-failed', again: true },
  'no runner comes': { why: 'run-failed', again: true },
  'it is lost, and nobody says why': { why: 'run-failed', again: false },
  'its order is refused': { why: 'run-failed', again: false },
  'its provider rejects the credential': { why: 'run-failed', again: false },
  'it hits the usage limit': { why: 'run-failed', again: false },
  'its setup fails': { why: 'run-failed', again: false },
  'it fails after maya asked it to stop': { why: 'run-failed', again: false },
  'maya stops it': { why: 'stopped', again: false },
  'maya stops it before it has a session': { why: 'stopped', again: false },
  'Spotlight stops it, as it takes too long': { why: 'too-late', again: false },
  'it ends without a word': { why: 'said-nothing', again: false },
  'it ends with words in its chat only': { why: 'said-nothing', again: false },
} as const;

export const ANSWERS = ['it answers', 'it passes the question on'] as const;

export type End = keyof typeof ENDS | (typeof ANSWERS)[number];

export const DID = [
  'nothing',
  'it had a tool call turned down',
  'it made a tool call that nobody heard the end of',
  'it pushed',
  'it took up what ada wrote',
] as const;

export type Did = (typeof DID)[number];

export const MEANWHILE = [
  'nothing happens',
  'maya answers',
  'milo takes the task over',
  'maya answers, and the task asks something else',
  'juno is paused',
  'juno reaches its ceiling',
  'juno comes close to its ceiling',
  'juno is deleted',
  'the news takes 5 minutes',
] as const;

export type Meanwhile = (typeof MEANWHILE)[number];

// ---- Work and Agents ----

export const JUNO = SpeakingAgent.of({ id: JUNO_ID.value, name: 'Juno' });
export const MILO = SpeakingAgent.of({ id: 'agent_2', name: 'Milo' });

const REACTIONS = [
  'work.wake-agent',
  'work.tell-agent-how-wake-up-ended',
  'work.wake-agent-for-question',
  'work.let-agent-sleep-for-closed-question',
  'work.wake-tagged-agents',
  'work.leave-question-of-lost-wake-up',
  'work.leave-unanswered-question',
  'work.drop-wake-up-that-is-over',
  'work.keep-wake-up-that-was-missed',
];

const SETUP = ChatSetup.of({
  harness: HarnessId.of('claude-code'),
  model: null,
  effort: null,
  repositories: [],
});

const FAILURES: Readonly<
  Partial<
    Record<
      End,
      { readonly event: RunEndedIntegrationEvent; readonly failure: string }
    >
  >
> = {
  'it fails, and keeps its session': {
    event: runFailed({ session: 'session_1' }),
    failure: 'exited',
  },
  'it fails, and loses its session': { event: runFailed(), failure: 'exited' },
  'its runners are lost': {
    event: runExhausted({ failure: 'runner-lost' }),
    failure: 'runner-lost',
  },
  'no runner comes': { event: runUnprovisioned(), failure: 'unprovisioned' },
  'its provider rejects the credential': {
    event: runFailed({ failure: 'credential-rejected' }),
    failure: 'credential-rejected',
  },
  'it hits the usage limit': {
    event: runFailed({ failure: 'usage-limited' }),
    failure: 'usage-limited',
  },
  'its setup fails': {
    event: runFailed({ failure: 'unprepared' }),
    failure: 'unprepared',
  },
  'it fails after maya asked it to stop': {
    event: runFailed(),
    failure: 'exited',
  },
};

const isForAgents = ({ name }: { readonly name: string }): boolean =>
  name === 'work.tell-agent-how-wake-up-ended';

const MAIN = 'chat_1';

const numberOf = ({ currentRunId }: Chat): number =>
  Number(currentRunId?.value.slice('run_'.length));

export class Questions {
  readonly left: { readonly why: string; readonly at: number }[] = [];

  // With those that go when the agent does.
  charged = 0;

  readonly instructions: (string | null)[] = [];

  // The question that has no wake-up yet is kept here while its news is late.
  protected late: DomainEvent[] | null = null;

  // The news that a question is no longer with its agent is kept here while it is late.
  protected lateOver: DomainEvent[] | null = null;

  // Called before Agents hears of a request.
  protected whileItIsAsked: (key: string) => Promise<void> = async () => {};

  protected agentsHearsLast = false;

  protected now = START;

  protected runs = 0;

  protected lastWordsAt: Date | null = null;

  protected heard = 0;

  // What each run ended with, to hear it again.
  protected readonly ended: DomainEvent[] = [];

  protected readonly facts = new Map<string, RunFacts>();

  protected readonly effects = new InMemoryEffects();

  protected readonly agents = new AgentWork(START, 20);

  // By their ids, with the main chat first.
  protected readonly places = new Map<string, Chat>();

  protected task = Task.add({
    line: LINE,
    at: stationAt('implementation').id,
    title: TaskTitle.of('Fix the login'),
    rank: RANK,
    startedByAgent: AgentStart.onItsOwn(JUNO),
    proposedIn: this.origin,
    now: START,
    newId: () => 'task_1',
  }).askedAbout(this.said('Which table?', Voice.station()), null);

  protected readonly chats = partial<ChatRepository>({
    find: async (id) => this.places.get(id.value) ?? null,
    mainOf: async () => this.places.get(MAIN) ?? null,
    add: async (chat: Chat) => {
      if (this.places.has(chat.id.value)) {
        throw new Error('It has this chat already');
      }

      this.chat = chat;
    },
    save: async (chat: Chat) => {
      this.chat = chat;
    },
  });

  protected readonly tasks = partial<TaskRepository>({
    find: async () => this.task,
    save: async (task: Task) => {
      this.task = task;
    },
  });

  protected readonly wakeUps = partial<WakeUpsPort>({
    request: async (request: WakeUpRequest) => {
      // Milo has nothing to do with whether juno tries again.
      if (!request.agentId.equals(JUNO.id)) {
        return 'waiting';
      }

      await this.whileItIsAsked(request.cause.key);

      const answer = await this.agents.wakes(request);

      if (answer === 'waiting') {
        this.instructions.push(request.cause.instruction);
      }

      return answer;
    },
    start: (wakeUpId, runId) => this.agents.starts(wakeUpId, runId.value),
    ended: (runId) => this.agents.ends(runId.value),
    cancel: (wakeUpId) => this.agents.drops(wakeUpId),
    closingOf: (agentId, key): Promise<Date | 'open' | null> =>
      this.agents.closingOf(agentId, key),
    questionClosed: ({ agentId, key }) =>
      agentId.equals(JUNO.id) ? this.agents.closes(key) : Promise.resolve(),
    causesFor: (id, runId) => this.agents.isFor(id, runId),
    tookTooLong: async (wakeUpId) =>
      this.agents.wakeUps.find((each) => each.id.value === wakeUpId)
        ?.endedLate ?? false,
  });

  protected readonly clock: ClockPort = {
    now: () => this.now,
    sleep: async () => {},
  };

  protected readonly traces = tracesOver(
    this.effects,
    { find: async (id) => aChatDispatch(id, this.chatOf(id).id) },
    { find: async (id) => this.places.get(id.value) ?? null },
  );

  protected readonly agentWakeUps = new AgentWakeUps(
    this.chats,
    { takenUp: (chat) => this.taken(chat) },
    this.wakeUps,
    partial({}),
    partial({}),
    standInsAmong(() => this.places.values()),
    { inTransaction: (work) => work() },
    this.clock,
    { hasMain: async () => true },
    this.tasks,
  );

  protected readonly questions = new TaskQuestions(
    this.tasks,
    this.chats,
    partial<LineMapsPort>({ findByStation: async () => LINE }),
    agentsOf(
      [JUNO, MILO].map(({ id, name }) =>
        partial<TeamAgent>({ id, teamId: TEAM_ID, name }),
      ),
    ),
    this.wakeUps,
    partial<TaskDispatching>({ runIdFor: async () => RunId.of('run_task') }),
    { inTransaction: (work) => work() },
    this.clock,
    partial<PersonReaderPort>({ find: async () => null }),
    this.traces,
    new SecondTries(
      partial<RunFactsPort>({
        of: async (ids) => ids.flatMap((id) => this.facts.get(id.value) ?? []),
      }),
      this.traces,
    ),
  );

  protected readonly outcomes = new ChatOutcomes(
    this.chats,
    { takenUp: (chat) => this.taken(chat) },
    partial<RunJournalReaderPort>({
      lastWordsReceivedAt: async () => this.lastWordsAt,
    }),
    { finished: async (chat) => chat },
    this.agentWakeUps,
  );

  protected readonly unordered = new DropUnorderedRun(
    this.tasks,
    this.chats,
    { takenUp: (chat) => this.taken(chat) },
    this.agentWakeUps,
    this.clock,
  );

  protected readonly subscribers = workSubscribers(
    partial<Parameters<typeof workSubscribers>[0]>({
      taskQuestions: this.questions,
      agentWakeUps: this.agentWakeUps,
    }),
  ).filter(({ name }) => REACTIONS.includes(name));

  constructor(
    // Else they are all in its main chat, as somebody planned the task in private with somebody else.
    protected readonly isInThreads: boolean,
  ) {
    this.chat = this.greeted();
  }

  // The one whose run began first of those that work. Else its main chat.
  protected get chat(): Chat {
    const working = [...this.places.values()]
      .filter(({ running }) => running)
      .sort((one, other) => numberOf(one) - numberOf(other));

    return firstOf(working) ?? present(this.places.get(MAIN));
  }

  protected set chat(chat: Chat) {
    this.places.set(chat.id.value, chat);
  }

  // Where the run is or was.
  protected chatOf(run: RunId): Chat {
    return present(
      [...this.places.values()].find(
        (each) =>
          each.hasCurrentRun(run) ||
          each.messages.some((message) => message.wasAcknowledgedBy(run)),
      ),
    );
  }

  get asked(): number {
    return this.agents.told.filter(({ kind }) => kind === 'wake-up.requested')
      .length;
  }

  get isWith(): 'juno' | 'milo' | 'nobody' {
    const { firstResponder } = this.task;

    return !firstResponder
      ? 'nobody'
      : firstResponder.is(JUNO.id)
        ? 'juno'
        : 'milo';
  }

  /** Threads that nobody wrote in, and that are still open though no run is there. */
  get openForNothing(): number {
    return [...this.places.values()].filter(
      ({ scope, currentRunId, resolvedAt, messages }) =>
        scope.question &&
        !currentRunId &&
        !resolvedAt &&
        messages.every(({ author }) => author === null),
    ).length;
  }

  get isAskedAgain(): boolean {
    return this.instructions.some(
      (each) => each?.startsWith('This is your second run') ?? false,
    );
  }

  protected get origin(): ProposalOrigin | null {
    return this.isInThreads
      ? null
      : ProposalOrigin.inChat({
          chatId: ChatId.of('chat_gone'),
          position: MessagePosition.of(0),
        });
  }

  protected get isTryingAgain(): boolean {
    const { currentRunId } = this.chat;

    return (
      currentRunId !== null &&
      (this.chat
        .wakeUpOf(currentRunId)
        ?.causes.some(({ key }) => key?.endsWith(':0:2')) ??
        false)
    );
  }

  protected get run(): RunId {
    const { currentRunId } = this.chat;

    if (!currentRunId) {
      throw new Error('Juno has no run');
    }

    return currentRunId;
  }

  protected get sinceStart(): number {
    return +this.now - +START;
  }

  // The news that was late arrives.
  protected async catchesUp(): Promise<void> {
    const late = [...(this.late ?? []), ...(this.lateOver ?? [])];

    this.late = null;
    this.lateOver = null;

    for (const event of late) {
      await this.hears(event);
    }

    await this.settles();
  }

  protected passes(ms: number): void {
    this.now = new Date(+this.now + ms);
    this.agents.now = this.now;
  }

  protected said(words: string, voice: Voice): NewNote {
    return { line: LINE, body: TaskNoteBody.of(words), at: this.now, voice };
  }

  // It introduces itself first.
  protected greeted(): Chat {
    const run = RunId.of('run_0');
    const { chat } = Chat.openMain({
      workspaceId: LINE.workspaceId,
      teamId: TEAM_ID,
      agent: JUNO.id,
      title: ChatTitle.of('Juno'),
      now: START,
      newId: () => MAIN,
    })
      .assignRun(run, START, SETUP)
      .runEnded(run, {
        session: HarnessSession.of('session_0'),
        claimedBy: null,
        lastWordsAt: null,
        endedAt: START,
      });

    chat.pullEvents();

    return chat;
  }

  // As its order does: Agents hears of the run before a runner can take it.
  protected async taken(chat: Chat): Promise<Chat> {
    this.runs += 1;

    const run = RunId.of(`run_${this.runs}`);
    const taken = chat.assignRun(run, this.now, SETUP);

    if (await this.agentWakeUps.starting(taken, run)) {
      this.agents.runIs(run.value, {
        started: true,
        ended: false,
        startedAt: this.now,
      });

      return taken;
    }

    throw new Error('Its run may not start');
  }

  protected async does(did: Did): Promise<void> {
    const call: Effect = {
      scope: RunEffectScopes.ofTool(this.run, Tool.of('start-task')),
      key: null,
      request: {},
    };

    switch (did) {
      case 'nothing':
        return;
      case 'it had a tool call turned down':
        await this.effects.claim(call);
        await this.effects.release(call);
        return;
      case 'it made a tool call that nobody heard the end of':
        await this.effects.claim(call);
        return;
      case 'it pushed':
        await this.traces.mark(this.run, 'push');
        return;
      case 'it took up what ada wrote':
        this.chat = this.chat.addMessage({
          by: UserId.of('ada'),
          body: ChatMessageBody.of('How is it going?'),
          at: this.now,
        });
        this.chat = this.chat.acknowledgeUpTo(
          this.run,
          MessagePosition.of(this.chat.messages.length - 1),
          this.now,
        );
    }
  }

  protected spends(dollars: number): void {
    this.agents.costs('run_1', {
      harness: { amount: dollars, currency: 'USD' },
      metered: { calls: 0, cost: null },
    });
  }

  protected async happens(meanwhile: Meanwhile): Promise<void> {
    const answer = (): Task =>
      this.task.answerAs(
        actingAs(PEOPLE.maya),
        openFrom(this.task),
        this.said('Users.', Voice.person(PEOPLE.maya)),
      );

    switch (meanwhile) {
      case 'nothing happens':
        return;
      case 'maya answers':
        this.task = answer();
        return;
      case 'milo takes the task over':
        this.task = this.task
          .tagAgents(
            [MILO],
            this.said('Can you take it?', Voice.person(PEOPLE.maya)),
            actingAs(PEOPLE.maya),
            TeamMembers.of([PEOPLE.maya]),
          )
          .takenOver(this.said('I take it.', Voice.agent(MILO)));
        return;
      case 'maya answers, and the task asks something else':
        this.task = answer().askedAbout(
          this.said('Which column?', Voice.station()),
          this.task.currentRunId,
        );
        return;
      case 'juno is paused':
        this.agents.pauses();
        return;
      case 'juno reaches its ceiling':
        this.spends(20);
        await this.agents.delivered();
        return;
      case 'juno comes close to its ceiling':
        this.spends(17);
        await this.agents.delivered();
        return;
      case 'juno is deleted':
        this.agents.isDeleted();
        return;
      case 'the news takes 5 minutes':
        this.passes(5 * MINUTE);
    }
  }

  protected async says(how: AnswerWay): Promise<void> {
    await this.questions.answer(
      JUNO.id,
      this.task.id,
      'The users table.',
      how,
      this.run,
      this.chat,
    );
  }

  // The run ends, and then its news arrives.
  protected async ends(
    end: End,
    meanwhile: () => Promise<void> = async () => {},
    times = 1,
    beforeItsTurn: () => Promise<void> = async () => {},
  ): Promise<void> {
    const run = this.run;
    const { id } = this.chat;

    this.lastWordsAt = null;

    if (end === 'it answers' || end === 'it passes the question on') {
      await this.says(end === 'it answers' ? 'answer' : 'pass-on');
    } else if (end === 'Spotlight stops it, as it takes too long') {
      this.agents.isStuck = () => true;
      this.agents.runIs(run.value, {
        started: true,
        ended: false,
        startedAt: new Date(+this.now - LAST_CHANCE),
      });
      await this.agents.looksAfter();
    }

    this.agents.runIs(run.value, { started: true, ended: true });

    const failed = FAILURES[end];

    this.facts.set(
      run.value,
      partial<RunFacts>({
        runId: run,
        state:
          failed || end === 'it is lost, and nobody says why'
            ? 'failed'
            : 'completed',
        failure: failed?.failure ?? null,
        stopRequested:
          end === 'it fails after maya asked it to stop' ||
          end === 'Spotlight stops it, as it takes too long' ||
          end === 'maya stops it' ||
          end === 'maya stops it before it has a session',
        endedAt: this.now,
      }),
    );

    if (end === 'it ends with words in its chat only') {
      this.lastWordsAt = this.now;
    }

    const endedAt = this.now.toISOString();

    await meanwhile();

    if (end === 'its order is refused') {
      await this.unordered.ofChat(
        new DispatchRefused(run, LINE.workspaceId, null, id, 'order-refused'),
      );
    } else {
      await this.outcomes.onRunEnded({
        ...(failed?.event ??
          (end === 'maya stops it' ||
          end === 'Spotlight stops it, as it takes too long'
            ? runStopped({ session: 'session_1' })
            : end === 'maya stops it before it has a session'
              ? runStopped()
              : end === 'it is lost, and nobody says why'
                ? runExhausted()
                : runEnded({ session: 'session_1' }))),
        runId: run.value,
        requester: requestedBy.chat(id.value, TEAM_ID.value),
        endedAt,
      });
    }

    const news = this.newsOfChats();

    this.ended.push(...news);

    for (const event of news) {
      for (let heard = 0; heard < times; heard += 1) {
        await this.hears(event);
      }
    }

    await beforeItsTurn();
    await this.settles();
  }

  protected async hearsAgain(): Promise<void> {
    for (const event of this.ended) {
      await this.hears(event);
    }

    await this.settles();
  }

  protected async hears(event: DomainEvent): Promise<void> {
    // Whoever tells Agents of an end comes first otherwise.
    const subscribers = this.agentsHearsLast
      ? [
          ...this.subscribers.filter((each) => !isForAgents(each)),
          ...this.subscribers.filter(isForAgents),
        ]
      : this.subscribers;

    for (const each of subscribers) {
      if (each.kinds.includes(event.kind)) {
        await each.handle(event, anOutboxRecord());
      }
    }
  }

  protected async hearsOfTask(): Promise<void> {
    for (const event of this.task.pullEvents()) {
      await this.hears(event);
    }
  }

  private newsOfChats(): readonly DomainEvent[] {
    return [...this.places.values()].flatMap((each) => [...each.pullEvents()]);
  }

  // Delivers all that is due in Work and in Agents, and what follows from it.
  protected async settles(): Promise<void> {
    for (let left = 100; left > 0; left -= 1) {
      const events = this.task.pullEvents();

      for (const event of events) {
        if (event instanceof TaskAskLeftToPeople) {
          this.left.push({
            why: event.because ?? 'unknown',
            at: +event.at - +START,
          });
        }

        if (this.late && event.kind === 'task.asked-agent') {
          this.late.push(event);
        } else if (
          this.lateOver &&
          event.kind === 'task.question-over-for-agent'
        ) {
          this.lateOver.push(event);
        } else {
          await this.hears(event);
        }
      }

      await this.agents.delivered();
      this.charged = Math.max(
        this.charged,
        this.agents.spends.flatMap(({ charges }) => charges).length,
      );

      const told = this.agents.told.slice(this.heard);

      this.heard = this.agents.told.length;

      for (const event of told) {
        for (const mapper of AGENTS_EVENT_MAPPERS) {
          if (mapper.from === event.kind) {
            const published = mapper.map(event, this.now);

            if (published) {
              await this.hears(published);
            }
          }
        }
      }

      const later = this.newsOfChats();

      for (const event of later) {
        await this.hears(event);
      }

      if (events.length + told.length + later.length === 0) {
        return;
      }
    }

    throw new Error('It never comes to rest');
  }
}
