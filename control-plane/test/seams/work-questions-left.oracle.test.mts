// Why people got a question that an agent had first. Work wakes the agent for it, and hears what becomes of that.
//
//   juno is paused                                             // → paused, at once
//   juno's run fails, yet keeps its session; the timer runs    // → its run failed
//   juno's run ends without a word, at 14:59                   // → said nothing
//   the same at 15:00, before the timer runs                   // → too late
//   juno's run gives way to a person; its next run fails       // → its run failed, and nothing before that
//   maya stops juno's run in its chat                          // → stopped by a person
//   Spotlight stops it, as it takes too long                   // → too late, whichever news comes first
//   paused; asked again for missed news, whose run fails       // → paused, and nothing after that
//   maya answers; juno's run fails                             // → juno did not leave it
import type { TeamAgent } from '@agents/application/ports/agents.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import type { RunEndedIntegrationEvent } from '@shared-kernel/application/integration-events/run-ended.integration-event';
import {
  WAKE_UP_ADMITTED,
  type WakeUpAdmittedIntegrationEvent,
} from '@shared-kernel/application/integration-events/wake-up-admitted.integration-event';
import { WAKE_UP_CANCELLED } from '@shared-kernel/application/integration-events/wake-up-cancelled.integration-event';
import { WAKE_UP_LAPSED } from '@shared-kernel/application/integration-events/wake-up-lapsed.integration-event';
import { WAKE_UP_REFUSED } from '@shared-kernel/application/integration-events/wake-up-refused.integration-event';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { ChatOutcomes } from '@work/application/events/handlers/chat-outcomes.handler';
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
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskAskLeftToPeople } from '@work/domain/events/task-ask-left-to-people.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { workSubscribers } from '@work/presentation/events/work.subscribers';

import { noting, saying, seen } from './histories';

const MINUTE = 60_000;
const OVER = 15 * MINUTE;

// ---- What the rule says ----

// Why people get the question, if juno still has it then and has time left. Unknown: nobody said why. Kept: juno keeps it.
const WAYS = {
  'juno is paused': 'paused',
  'juno is at its ceiling': 'at-ceiling',
  'juno is gone': 'agent-gone',
  'juno was refused before': 'unknown',
  'the wake-up waits, and is refused as juno is paused': 'paused',
  'the wake-up waits, and is refused at the ceiling': 'at-ceiling',
  'the wake-up goes with juno': 'agent-gone',
  'the wake-up goes with its chat': 'run-failed',
  'the wake-up is cancelled by an older server': 'unknown',
  // Only what the task said closed it, and juno has the question again by now.
  'the wake-up goes as its question was closed': 'kept',
  'the wake-up lapses': 'run-failed',
  'no run starts': 'run-failed',
  'its run fails, and keeps its session': 'run-failed',
  'its run fails, and loses its session': 'run-failed',
  'its run is lost, and its chat does not say so': 'run-failed',
  'its run ends without a word': 'said-nothing',
  'its run ends with words in its chat only': 'said-nothing',
  'maya stops its run': 'stopped',
  'maya stops its run before it has a session': 'stopped',
  'maya stops its run after words in its chat': 'stopped',
  'its run takes too long, and is stopped': 'too-late',
  'its run takes too long, and its end is heard of first': 'too-late',
  'its run takes too long, and is stopped before it has a session': 'too-late',
  'its run takes too long, and its end without a session is heard of first':
    'too-late',
  'its run waits too long, and is cancelled': 'too-late',
  'its run waits too long, and its end is heard of first': 'too-late',
  'its run gives way to a person': 'kept',
  'a wake-up for missed news is refused at the ceiling': 'kept',
  'the run of a wake-up for missed news fails': 'kept',
  'juno passes it on': 'passed-on',
  'the timer runs': 'kept',
  'juno answers': 'answered',
  'maya answers': 'taken',
} as const;

type Way = keyof typeof WAYS;

const ALL = Object.keys(WAYS).filter((each): each is Way => each in WAYS);

// The run of the wake-up is over with these.
const ENDS_ITS_RUN: readonly Way[] = [
  'no run starts',
  'its run fails, and keeps its session',
  'its run fails, and loses its session',
  'its run is lost, and its chat does not say so',
  'its run ends without a word',
  'its run ends with words in its chat only',
  'maya stops its run',
  'maya stops its run before it has a session',
  'maya stops its run after words in its chat',
  'its run takes too long, and is stopped',
  'its run takes too long, and its end is heard of first',
  'its run takes too long, and is stopped before it has a session',
  'its run takes too long, and its end without a session is heard of first',
  'its run waits too long, and is cancelled',
  'its run waits too long, and its end is heard of first',
];

const NEWS_RUN: Way = 'the run of a wake-up for missed news fails';

// None of these ends what juno does for the question, also once its time is over.
const LEAVES_IT: readonly Way[] = [
  'its run gives way to a person',
  'the wake-up goes as its question was closed',
  'a wake-up for missed news is refused at the ceiling',
  NEWS_RUN,
];

const TIMES = [0, OVER - 1, OVER, OVER + MINUTE] as const;

interface Step {
  readonly way: Way;
  // Since the task asked.
  readonly at: number;
}

interface Left {
  readonly why: string;
  readonly at: number;
}

interface Expected {
  // Every time that it was left to people.
  readonly left: readonly Left[];
  readonly has: boolean;
}

const expectedOf = (steps: readonly Step[]): Expected => {
  let had: Expected = { left: [], has: true };
  // After a run gave way, the question waits in the chat, and the next run there takes it along, whatever that run is for.
  let waits = false;

  for (const { way, at } of steps) {
    const takesItAlong = waits && way === NEWS_RUN;
    const why = takesItAlong ? 'run-failed' : WAYS[way];
    const isOver = at >= OVER;

    waits ||= way === 'its run gives way to a person';

    if (!had.has) {
      continue;
    }

    if (way === 'maya answers' || (way === 'juno answers' && !isOver)) {
      had = { ...had, has: false };
    } else if (
      isOver ? takesItAlong || !LEAVES_IT.includes(way) : why !== 'kept'
    ) {
      had = {
        left: [{ why: isOver ? 'too-late' : why, at }],
        has: false,
      };
    }
  }

  return had;
};

// It asks nothing any more, so nobody can answer it or pass it on.
const isAnswered = ({ way, at }: Step): boolean =>
  way === 'maya answers' || (way === 'juno answers' && at < OVER);

const canFollow = (first: Step, second: Step): boolean =>
  second.at >= first.at &&
  !(ENDS_ITS_RUN.includes(first.way) && isOfARun(second.way)) &&
  !(
    isAnswered(first) &&
    ['juno passes it on', 'juno answers', 'maya answers'].includes(second.way)
  ) &&
  // It answers after people got it, and that comes as advice.
  !(
    second.way === 'juno answers' &&
    second.at < OVER &&
    !expectedOf([first]).has
  );

const isOfARun = (way: Way): boolean =>
  ENDS_ITS_RUN.includes(way) || way === 'its run gives way to a person';

const STEPS: readonly Step[] = ALL.flatMap((way) =>
  TIMES.map((at) => ({ way, at })),
);

const HISTORIES: readonly (readonly Step[])[] = [
  ...STEPS.map((each) => [each]),
  ...STEPS.flatMap((first) =>
    STEPS.filter((second) => canFollow(first, second)).map((second) => [
      first,
      second,
    ]),
  ),
];

// ---- Work ----

const JUNO = SpeakingAgent.of({ id: 'agent_juno', name: 'Juno' });

const REACTIONS = [
  'work.wake-agent',
  'work.wake-agent-for-question',
  'work.leave-question-of-lost-wake-up',
  'work.leave-unanswered-question',
  'work.drop-wake-up-that-is-over',
  'work.keep-wake-up-that-was-missed',
];

class Working {
  readonly left: Left[] = [];

  private now = START;

  private runs = 0;

  private answer: Awaited<ReturnType<WakeUpsPort['request']>> = 'waiting';

  // Its first run greets the team, and is over.
  private chat = this.ended(
    this.taken(
      Chat.openMain({
        workspaceId: LINE.workspaceId,
        teamId: TEAM_ID,
        agent: JUNO.id,
        title: ChatTitle.of('Juno'),
        now: START,
        newId: () => 'chat_1',
      }),
    ),
    RunId.of('run_1'),
    START,
  );

  private task = Task.add({
    line: LINE,
    at: stationAt('implementation').id,
    title: TaskTitle.of('Fix the login'),
    rank: RANK,
    startedByAgent: AgentStart.onItsOwn(JUNO),
    now: START,
    newId: () => 'task_1',
  }).askedAbout(this.said('Which table?', Voice.station()), null);

  private readonly asked = this.task.pullEvents();

  private readonly tasks = partial<TaskRepository>({
    find: async () => this.task,
    save: async (task: Task) => {
      this.task = task;
      this.left.push(
        ...task.pullEvents().flatMap((event) =>
          event instanceof TaskAskLeftToPeople
            ? [
                {
                  why: event.because ?? 'unknown',
                  at: +event.at - +START,
                },
              ]
            : [],
        ),
      );
    },
    withAgentAnswerDueBefore: async (at: Date) =>
      this.task.firstResponder?.isOver(at)
        ? [{ id: this.task.id, workspaceId: this.task.workspaceId }]
        : [],
  });

  private readonly chats = partial<ChatRepository>({
    find: async () => this.chat,
    mainOf: async () => this.chat,
    save: async (chat: Chat) => {
      this.chat = chat;
    },
  });

  private readonly wakeUps = partial<WakeUpsPort>({
    request: async () => this.answer,
    cancel: async () => undefined,
    // Every end is of the turn that Juno has now.
    closingOf: async () => 'open',
    tookTooLong: async (reference) => this.late.has(reference),
    questionClosed: async () => undefined,
    // Nothing closes a question of a wake-up here that has a run, so it is still for all that the chat was told.
    causesFor: async (reference) =>
      this.chat.messages
        .find(({ wakeUp }) => wakeUp?.reference === reference)
        ?.wakeUp?.causes.map((each) => ({ ...each, key: each.key ?? '' })) ??
      null,
  });

  private readonly late = new Set<string>();

  private readonly agentWakeUps = new AgentWakeUps(
    this.chats,
    { takenUp: async (chat) => this.taken(chat) },
    this.wakeUps,
    partial({}),
    partial({}),
    standInsAmong(() => [this.chat]),
    { inTransaction: (work) => work() },
    { now: () => this.now, sleep: async () => {} },
    { hasMain: async () => true },
    this.tasks,
  );

  private readonly questions = new TaskQuestions(
    this.tasks,
    this.chats,
    partial<LineMapsPort>({ findByStation: async () => LINE }),
    agentsOf([
      partial<TeamAgent>({ id: JUNO.id, teamId: TEAM_ID, name: 'Juno' }),
    ]),
    this.wakeUps,
    partial<TaskDispatching>({ runIdFor: async () => RunId.of('run_task') }),
    { inTransaction: (work) => work() },
    { now: () => this.now, sleep: async () => {} },
    partial<PersonReaderPort>({ find: async () => null }),
    { markReply: async () => undefined },
    { mayFollow: async () => false },
  );

  private lastWordsAt: Date | null = null;

  private readonly outcomes = new ChatOutcomes(
    this.chats,
    { takenUp: async (chat) => chat },
    partial<RunJournalReaderPort>({
      lastWordsReceivedAt: async () => this.lastWordsAt,
    }),
    { finished: async (chat) => chat },
    this.agentWakeUps,
  );

  private readonly subscribers = workSubscribers(
    partial<Parameters<typeof workSubscribers>[0]>({
      taskQuestions: this.questions,
      agentWakeUps: this.agentWakeUps,
    }),
  );

  get has(): boolean {
    return this.task.firstResponder !== null;
  }

  async goes({ way, at }: Step): Promise<void> {
    this.now = new Date(+START + at);

    switch (way) {
      case 'juno is paused':
        return this.isAsked({ refused: 'paused' });
      case 'juno is at its ceiling':
        return this.isAsked({ refused: 'at-ceiling' });
      case 'juno is gone':
        return this.isAsked({ refused: 'gone' });
      case 'juno was refused before':
        return this.isAsked({ refused: null });
      case 'the wake-up waits, and is refused as juno is paused':
        await this.isAsked('waiting');
        return this.hears(this.news(WAKE_UP_REFUSED, 'paused'));
      case 'the wake-up waits, and is refused at the ceiling':
        await this.isAsked('waiting');
        return this.hears(this.news(WAKE_UP_REFUSED, 'at-ceiling'));
      case 'the wake-up goes with juno':
        return this.hears(this.news(WAKE_UP_CANCELLED, 'agent-gone'));
      case 'the wake-up goes with its chat':
        return this.hears(this.news(WAKE_UP_CANCELLED, 'conversation-gone'));
      case 'the wake-up goes as its question was closed':
        return this.hears(this.news(WAKE_UP_CANCELLED, 'question-closed'));
      case 'the wake-up is cancelled by an older server':
        return this.hears(this.news(WAKE_UP_CANCELLED));
      case 'the wake-up lapses':
        return this.hears(this.news(WAKE_UP_LAPSED));
      case 'no run starts':
        return this.runEnds(null);
      case 'its run fails, and keeps its session':
        return this.runEnds(runFailed({ session: 'session_1' }));
      case 'its run fails, and loses its session':
        return this.runEnds(runFailed());
      case 'its run is lost, and its chat does not say so':
        return this.runEnds(runExhausted());
      case 'its run ends without a word':
        return this.runEnds(runEnded({ session: 'session_1' }));
      case 'its run ends with words in its chat only':
        return this.runEnds(runEnded({ session: 'session_1' }), this.now);
      case 'maya stops its run':
        return this.runEnds(runStopped({ session: 'session_1' }));
      case 'maya stops its run before it has a session':
        return this.runEnds(runStopped());
      case 'maya stops its run after words in its chat':
        return this.runEnds(runStopped({ session: 'session_1' }), this.now);
      case 'its run takes too long, and is stopped':
        return this.takesTooLong(runStopped({ session: 'session_1' }), 'after');
      case 'its run takes too long, and its end is heard of first':
        return this.takesTooLong(
          runStopped({ session: 'session_1' }),
          'before',
        );
      case 'its run takes too long, and is stopped before it has a session':
        return this.takesTooLong(runStopped(), 'after');
      case 'its run takes too long, and its end without a session is heard of first':
        return this.takesTooLong(runStopped(), 'before');
      case 'its run waits too long, and is cancelled':
        return this.takesTooLong(runCancelled(), 'after');
      case 'its run waits too long, and its end is heard of first':
        return this.takesTooLong(runCancelled(), 'before');
      case 'its run gives way to a person':
        return this.runEnds(runCancelled());
      case 'a wake-up for missed news is refused at the ceiling':
        return this.hears(this.news(WAKE_UP_REFUSED, 'at-ceiling', 'resumed'));
      case 'the run of a wake-up for missed news fails':
        return this.runEnds(runFailed(), null, 'resumed');
      case 'juno passes it on':
        await this.questions.answer(
          JUNO.id,
          this.task.id,
          'Ask.',
          'pass-on',
          RunId.of('run_2'),
          this.chat,
        );
        return;
      case 'juno answers':
        await this.questions.answer(
          JUNO.id,
          this.task.id,
          'Users.',
          'answer',
          RunId.of('run_2'),
          this.chat,
        );
        return;
      case 'the timer runs':
        return this.questions.leaveOverdue();
      case 'maya answers':
        return this.tasks.save(
          this.task.answerAs(
            actingAs(PEOPLE.maya),
            openFrom(this.task),
            this.said('Users.', Voice.person(PEOPLE.maya)),
          ),
        );
    }
  }

  private said(words: string, voice: Voice) {
    return {
      line: LINE,
      body: TaskNoteBody.of(words),
      at: this.now,
      voice,
    };
  }

  private async hears(event: DomainEvent): Promise<void> {
    for (const each of this.subscribers) {
      if (REACTIONS.includes(each.name) && each.kinds.includes(event.kind)) {
        await each.handle(event, anOutboxRecord());
      }
    }
  }

  private async isAsked(answer: typeof this.answer): Promise<void> {
    this.answer = answer;

    for (const event of this.asked) {
      await this.hears(event);
    }
  }

  // Once it may work again, an agent is asked again for the news that it missed, and not for a question.
  private news(
    kind: string,
    because?: string,
    cause: 'task-asked' | 'resumed' = 'task-asked',
  ): WakeUpAdmittedIntegrationEvent {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    return {
      kind,
      wakeUpId: cause === 'resumed' ? 'wake_2' : 'wake_1',
      agentId: JUNO.id.value,
      workspaceId: LINE.workspaceId.value,
      teamId: TEAM_ID.value,
      place: { kind: 'main', reference: null },
      trust: 'internal',
      causes: [
        {
          kind: cause,
          key:
            cause === 'resumed'
              ? 'resumed:2026-12-29'
              : `task-asked:${this.task.id.value}:0`,
          subject: 'Fix the login',
          instruction: null,
          late: false,
          happened: null,
        },
      ],
      ...(because === undefined ? {} : { because }),
    } as unknown as WakeUpAdmittedIntegrationEvent;
  }

  private taken(chat: Chat): Chat {
    this.runs += 1;

    return chat.assignRun(
      RunId.of(`run_${this.runs}`),
      this.now,
      ChatSetup.of({
        harness: HarnessId.of('claude-code'),
        model: null,
        effort: null,
        repositories: [],
      }),
    );
  }

  private ended(chat: Chat, run: RunId, lastWordsAt: Date | null): Chat {
    return chat.runEnded(run, {
      session: HarnessSession.of('session_1'),
      claimedBy: null,
      lastWordsAt,
      endedAt: this.now,
    }).chat;
  }

  // Spotlight ends the run and its wake-up together, and the news of the two can come in either order.
  private async takesTooLong(
    ending: RunEndedIntegrationEvent,
    ends: 'before' | 'after',
  ): Promise<void> {
    const cancelled = this.news(WAKE_UP_CANCELLED, 'took-too-long');

    await this.hears(this.news(WAKE_UP_ADMITTED));

    // After one that gave way, the wake-up gets another run.
    if (!this.chat.currentRunId) {
      this.chat = this.taken(this.chat);
    }

    this.late.add('wake_1');

    if (ends === 'after') {
      await this.hears(cancelled);
    }

    await this.runEnds(ending);

    if (ends === 'before') {
      await this.hears(cancelled);
    }
  }

  // Runs says how it ended. Null: no runner took it.
  private async runEnds(
    ending: RunEndedIntegrationEvent | null,
    lastWordsAt: Date | null = null,
    cause: 'task-asked' | 'resumed' = 'task-asked',
  ): Promise<void> {
    await this.hears(this.news(WAKE_UP_ADMITTED, undefined, cause));

    // After one that gave way, the wake-up gets another run.
    const working = this.chat.currentRunId ? this.chat : this.taken(this.chat);
    const run = working.currentRunId;

    if (!run) {
      throw new Error('its wake-up has no run');
    }

    working.pullEvents();
    this.chat = working;

    if (ending) {
      this.lastWordsAt = lastWordsAt;
      await this.outcomes.onRunEnded({
        ...ending,
        runId: run.value,
        requester: requestedBy.chat(working.id.value, TEAM_ID.value),
        endedAt: this.now.toISOString(),
      });
    } else {
      this.chat = working.runNotStarted(run);
    }

    for (const event of this.chat.pullEvents()) {
      await this.hears(event);
    }
  }
}

const RULE = 'people get it once, with the reason that holds';

oracleProperty({
  id: 'work-questions-left',
  law: {
    statement:
      'When an agent no longer has a question that it had first, the task says so once, at that moment and with exactly one reason: the agent passed it on, was too late, its run failed or none could start, its run ended and it had said nothing on the task, it was paused, at its ceiling or gone, or a person stopped its run in its chat. A run that a person stopped counts as stopped whether or not it kept its session or had written in its chat. A run that failed counts as failed also when it kept its session, and one that lost its session also when its chat does not say that it failed. Once the 15 minutes are over the reason is that it was too late, whatever else happens then and also before the timer runs. That is the reason too for a run that Spotlight stopped or took out of the queue because it took too long, whether its end or that news comes first, and it never counts as stopped by a person. What happens after the question was left, answered by the agent or taken by a person changes nothing and says nothing. A run that gives way to a person leaves nothing: the question waits for the next run in the chat, and ends with that one. A wake-up that was cancelled because the question had been closed leaves nothing, as the agent can have the question again by then. A wake-up for news that the agent missed leaves nothing either, unless its run took the question along like that. Where nobody said why, the reason is not known, and none is made up.',
    authority:
      "The owner's plan for reliable agents, part 9, of 2026-12-29: of the questions that an agent had first, show why the others reached people without it. Each question has exactly one outcome, and what has no reason is not known.",
    limits:
      'One question of one agent, in its team chat, and up to two things that happen. The ends of a run come as Runs tells them: that it says stopped only of a run that a person stopped, or that Spotlight stopped as it took too long, is taken as given. When Spotlight does that is in agent-late-questions. The wake-ups are not real: that Agents says the right reason is in agent-wake-ups. That a person stops the run of the task itself is in work-stopped-answers, and that a question comes to need a person, or another agent takes it over, in work-agents-answers. No run here gets a second try: that is in work-second-tries. An agent that a person gives the question to again can leave it a second time; Insights counts the first, which insights-agent-questions checks.',
  },
  owns: [
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.leftToPeople',
    'src/contexts/work/application/services/task-questions.service.ts#TaskQuestions.wakeUpOver',
    'src/contexts/work/application/services/task-questions.service.ts#TaskQuestions.onAsked',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.hasFailed',
    'src/contexts/work/application/events/handlers/chat-outcomes.handler.ts#ChatOutcomes.onRunEnded',
    'src/contexts/work/application/services/agent-wake-ups.service.ts#AgentWakeUps.wakeUpOf',
  ],
  histories: HISTORIES,
  label: (steps) =>
    steps
      .map(({ way, at }) => `${way} after ${at / MINUTE} minutes`)
      .join('; '),
  model: expectedOf,
  driver: noting(async (steps, observe) => {
    const working = new Working();

    for (const step of steps) {
      await working.goes(step);
    }

    observe('left', { left: working.left, has: working.has });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('left', RULE, seen(observations, 'left'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it says that juno passed on what it never heard of',
      law: RULE,
      history: { enumerated: 0 },
      corrupt: saying('left', {
        left: [{ why: 'passed-on', at: 0 }],
        has: false,
      }),
    },
  ],
});
