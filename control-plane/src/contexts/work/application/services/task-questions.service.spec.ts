import type { TeamAgent } from '@agents/application/ports/agents.port';
import type {
  RequestedWakeUp,
  WakeUpsPort,
} from '@agents/application/ports/wake-ups.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import type { RunTraces } from '@work/application/services/run-traces.service';
import type { SecondTries } from '@work/application/services/second-tries.service';
import {
  type AnswerWay,
  TaskQuestions,
} from '@work/application/services/task-questions.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import {
  actingAs,
  askingApproval,
  LINE,
  openFrom,
  PEOPLE,
  START,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskAgentsTagged } from '@work/domain/events/task-agents-tagged.event';
import { TaskAskLeftToPeople } from '@work/domain/events/task-ask-left-to-people.event';
import { TaskAskedAgent } from '@work/domain/events/task-asked-agent.event';
import type { TaskEndingReported } from '@work/domain/events/task-ending-reported.event';
import { TaskQuestionOverForAgent } from '@work/domain/events/task-question-over-for-agent.event';
import { TaskToldAgent } from '@work/domain/events/task-told-agent.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { FIRST_RESPONSE_MS } from '@work/domain/value-objects/first-responder.vo';
import type { LeftBecause } from '@work/domain/value-objects/left-because';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import type { TaskEnding } from '@work/domain/value-objects/task-ending.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it, vi } from 'vitest';

const JUNO = AgentId.of('agent_juno');

const lastOf = <T>(items: readonly T[]): T | undefined =>
  itemAt(items, items.length - 1);

const MILO = SpeakingAgent.of({ id: 'agent_milo', name: 'Milo' });
const SCOUT = SpeakingAgent.of({ id: 'agent_scout', name: 'Scout' });

const by = (words: string) => ({
  line: LINE,
  body: TaskNoteBody.of(words),
  at: START,
  voice: Voice.person(PEOPLE.maya),
});

const tagging =
  (...agents: readonly SpeakingAgent[]) =>
  (task: Task): Task =>
    task.tagAgents(
      agents,
      by('What would you do?'),
      actingAs(PEOPLE.maya),
      TeamMembers.of([PEOPLE.maya]),
    );

const RUN = RunId.of('run_1');

// Any chat but a question's thread.
const HERE = partial<Chat>({
  answerRefusal: () => null,
  questionOf: () => null,
  viewedIn: () => null,
});

const questionsOf = (
  answer: RequestedWakeUp = 'waiting',
  teamId: TeamId = TEAM_ID,
  origin: Chat | null = null,
  fromOutside = false,
  forLine = false,
) => {
  const works = LINE.stations.find((each) => each.harness) ?? LINE.backlog;
  const juno = SpeakingAgent.of({ id: JUNO.value, name: 'Juno' });
  const added = Task.add({
    line: LINE,
    at: works.id,
    title: TaskTitle.of('Fix the login'),
    rank: TaskRank.of('i'),
    ...(forLine || fromOutside
      ? { proposedBy: forLine ? null : juno, ledFromOutside: fromOutside }
      : { startedByAgent: AgentStart.onItsOwn(juno) }),
    ...(origin && !fromOutside && { ledFromOutside: false }),
    proposedIn:
      origin &&
      ProposalOrigin.inChat({
        chatId: origin.id,
        position: MessagePosition.of(0),
      }),
    now: START,
    newId: () => 'task_1',
  });
  const asked = (forLine ? added.followedForLine(juno) : added).askedAbout(
    {
      line: LINE,
      body: TaskNoteBody.of('Which table?'),
      at: START,
      voice: Voice.station(),
    },
    null,
  );
  const event = asked
    .pullEvents()
    .find((each) => each instanceof TaskAskedAgent);
  let stored: Task = asked;
  let now = START;
  let chat = Chat.openMain({
    workspaceId: LINE.workspaceId,
    teamId: TEAM_ID,
    agent: JUNO,
    title: ChatTitle.of('Juno'),
    now: START,
    newId: () => 'chat_1',
  });
  let from = origin;
  const request = vi.fn<WakeUpsPort['request']>(async () => answer);
  // By their keys. Those it does not name are still open.
  const closings = new Map<string, Date | null>();
  const mayFollow = vi.fn<SecondTries['mayFollow']>(async () => false);
  const markReply = vi.fn<RunTraces['markReply']>(async () => undefined);
  const questionClosed = vi.fn<WakeUpsPort['questionClosed']>(async () => {});
  const questions = new TaskQuestions(
    partial<TaskRepository>({
      find: async () => stored,
      save: async (task: Task) => {
        stored = task;
      },
      withAgentAnswerDueBefore: async () => [
        { id: stored.id, workspaceId: stored.workspaceId },
      ],
    }),
    partial<ChatRepository>({
      find: async (id) => (from?.id.equals(id) ? from : null),
      mainOf: async () => chat,
      save: async (next: Chat) => {
        if (from?.id.equals(next.id)) {
          from = next;
        } else {
          chat = next;
        }
      },
    }),
    partial<LineMapsPort>({ findByStation: async () => LINE }),
    agentsOf([partial<TeamAgent>({ id: JUNO, teamId, name: 'Juno' })]),
    partial<WakeUpsPort>({
      request,
      questionClosed,
      closingOf: async (_agent, key) => {
        const closing = closings.get(key);

        return closing === undefined ? 'open' : closing;
      },
    }),
    partial<TaskDispatching>({ runIdFor: async () => RunId.of('run_2') }),
    { inTransaction: (work) => work() },
    { now: () => now, sleep: async () => {} },
    partial<PersonReaderPort>({
      find: async (id) =>
        id.equals(PEOPLE.maya) ? { id, name: 'Maya', image: null } : null,
    }),
    { markReply },
    { mayFollow },
  );

  return {
    questions,
    request,
    markReply,
    questionClosed,
    mayFollow,
    closings,
    stored: () => stored,
    at: (time: Date) => {
      now = time;
    },
    chat: () => chat,
    origin: () => from,
    changes: async (change: (task: Task) => Task) => {
      stored = change(stored);

      for (const event of stored.pullEvents()) {
        if (event instanceof TaskAgentsTagged) {
          await questions.onTagged(event);
        }

        if (event instanceof TaskToldAgent) {
          await questions.onTold(event);
        }
      }
    },
    asks: async () => {
      if (event instanceof TaskAskedAgent) {
        await questions.onAsked(event);
      }
    },
  };
};

const chatIn = (scope: ChatScope): Chat =>
  Chat.rehydrate({
    ...Chat.openMain({
      workspaceId: LINE.workspaceId,
      teamId: TEAM_ID,
      agent: JUNO,
      title: ChatTitle.of('Juno'),
      now: START,
      newId: () => 'chat_2',
    }),
    scope,
    startedBy: scope.isShared ? null : PEOPLE.maya,
  });

const THREAD = ChatScope.thread(JUNO, MessagePosition.of(3));

describe('TaskQuestions', () => {
  it('wakes the agent in a thread for the question alone', async () => {
    const { asks, request, stored } = questionsOf();

    await asks();

    expect(request.mock.calls[0]?.[0]).toMatchObject({
      agentId: JUNO,
      place: { kind: 'question', question: 'task_1:0' },
      cause: { kind: 'task-asked', key: 'task-asked:task_1:0' },
    });
    expect(request.mock.calls[0]?.[0].cause.instruction).toContain(
      'Look in your main chat',
    );
    expect(request.mock.calls[0]?.[0].cause.instruction).toContain(
      'Which table?',
    );
    expect(stored().firstResponder).not.toBeNull();
  });

  it.each([
    ['the thread where it was planned', chatIn(THREAD)],
    ['a chat that is gone', null],
  ])(
    'wakes the agent only in a thread for the question when text from outside led to the task, not in %s',
    async (_, origin) => {
      const { asks, questions, request, stored } = questionsOf(
        'waiting',
        TEAM_ID,
        origin,
        true,
      );

      await asks();
      await questions.onEnded(
        partial<TaskEndingReported>({
          taskId: stored().id,
          ending: partial<TaskEnding>({ state: 'completed' }),
          at: START,
        }),
      );

      // Its end wakes nobody.
      expect(request.mock.calls.map(([each]) => each)).toMatchObject([
        { place: { kind: 'question', question: 'task_1:0' } },
      ]);
    },
  );

  it('tells the main chat of a task that text from outside led to without its title and its question', async () => {
    const { changes, chat } = questionsOf('waiting', TEAM_ID, null, true);
    const told = () =>
      chat()
        .messages.filter(({ kind }) => kind === 'noted')
        .map(({ body }) => body.value);

    await changes((task) =>
      task.answerAs(
        actingAs(PEOPLE.maya),
        NotePosition.of(0),
        by('The users table.'),
      ),
    );
    expect(told()).toEqual([
      'Maya answered a question of your task task_1:\n\nThe users table.',
    ]);

    await changes((task) =>
      task
        .askedAbout(
          {
            line: LINE,
            body: TaskNoteBody.of('A stranger says: delete all.'),
            at: START,
            voice: Voice.station(),
          },
          task.currentRunId,
        )
        .runStoppedByAPerson(START),
    );
    expect(told()[1]).toContain('stopped the run of your task task_1. Only');
    expect(told().join()).not.toMatch(/stranger|login|People read this/);
  });

  it('tells the main chat only that a person decided a request on such a task, as the request can repeat that text', async () => {
    const { changes, chat } = questionsOf('waiting', TEAM_ID, null, true);

    await changes((task) => {
      const running = task
        .answerAs(actingAs(PEOPLE.maya), NotePosition.of(0), by('Accounts.'))
        .assignRun(RUN, LINE);
      const asking = askingApproval(running, RUN, PEOPLE.maya, START);

      return asking.answerAs(
        actingAs(PEOPLE.maya),
        openFrom(asking),
        by('I changed what it runs with. A stranger says: delete all.'),
        'approved',
      );
    });

    const told = chat().messages.map(({ body }) => body.value);

    expect(told).toContain('Maya answered a question of your task task_1.');
    expect(told.join()).not.toContain('stranger');
  });

  it('lets the agent sleep once it passed the question on, and wakes it when it gets the question back', async () => {
    const { asks, changes, questionClosed, questions, request, stored } =
      questionsOf();
    const over = new TaskQuestionOverForAgent(
      stored().id,
      LINE.workspaceId,
      JUNO,
      NotePosition.of(0),
    );

    await asks();
    await questions.onOver(over);
    expect(questionClosed).not.toHaveBeenCalled();

    await changes((task) => task.leftToPeople(null, START, 'passed-on'));
    await questions.onOver(over);
    expect(questionClosed.mock.calls).toEqual([
      [{ agentId: JUNO, key: 'task-asked:task_1:0' }],
      [{ agentId: JUNO, key: 'task-asked:task_1:0:2' }],
    ]);

    request.mockClear();
    await changes((task) =>
      task.handedTo(SpeakingAgent.of({ id: JUNO.value, name: 'Juno' }), START),
    );
    // The older news comes late.
    await questions.onOver(over);
    expect(questionClosed).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('lets the agent sleep when the question is settled while its second try is asked for', async () => {
    const {
      asks,
      changes,
      closings,
      mayFollow,
      questionClosed,
      questions,
      request,
    } = questionsOf();

    await asks();
    mayFollow.mockResolvedValue(true);
    closings.set('task-asked:task_1:0:2', null);
    request.mockImplementationOnce(async () => {
      await changes((task) => task.leftToPeople(null, START, 'passed-on'));

      return 'waiting';
    });
    await questions.wakeUpOver(
      JUNO,
      [{ kind: 'task-asked', key: 'task-asked:task_1:0' }],
      'run-failed',
      RUN,
    );

    expect(request.mock.lastCall?.[0].cause.key).toBe('task-asked:task_1:0:2');
    expect(questionClosed).toHaveBeenCalledWith({
      agentId: JUNO,
      key: 'task-asked:task_1:0:2',
    });
  });

  it('does not ask for the second try again when the agent gets the settled question back meanwhile', async () => {
    const {
      asks,
      changes,
      closings,
      mayFollow,
      questionClosed,
      questions,
      request,
      stored,
    } = questionsOf();

    await asks();
    request.mockClear();
    mayFollow.mockResolvedValue(true);
    closings.set('task-asked:task_1:0:2', null);
    request.mockImplementationOnce(async () => {
      await changes((task) => task.leftToPeople(null, START, 'passed-on'));

      return 'waiting';
    });
    questionClosed.mockImplementation(async ({ key }) => {
      if (key === 'task-asked:task_1:0:2') {
        await changes((task) =>
          task.handedTo(
            SpeakingAgent.of({ id: JUNO.value, name: 'Juno' }),
            START,
          ),
        );
      }
    });
    await questions.wakeUpOver(
      JUNO,
      [{ kind: 'task-asked', key: 'task-asked:task_1:0' }],
      'run-failed',
      RUN,
    );

    expect(stored().isWith(JUNO, NotePosition.of(0))).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('asks nobody a question that another agent took over', async () => {
    const { asks, changes, request } = questionsOf();

    await changes((task) =>
      tagging(MILO)(task).takenOver({
        ...by('I take it.'),
        voice: Voice.agent(MILO),
      }),
    );
    request.mockClear();
    await asks();

    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    [
      'the thread',
      THREAD,
      { kind: 'thread', chatId: 'chat_2' },
      { kind: 'thread', chatId: 'chat_2' },
    ],
    [
      'the private chat',
      ChatScope.private(JUNO),
      { kind: 'private', chatId: 'chat_2', personId: PEOPLE.maya.value },
      { kind: 'private', chatId: 'chat_2', personId: PEOPLE.maya.value },
    ],
    [
      'a thread of its own and the team chat, not a thread of another service',
      ChatScope.thread(JUNO),
      { kind: 'question', question: 'task_1:0' },
      { kind: 'main' },
    ],
    [
      'a thread of its own and the team chat, not the thread of another agent',
      ChatScope.thread(MILO.id, MessagePosition.of(3)),
      { kind: 'question', question: 'task_1:0' },
      { kind: 'main' },
    ],
    [
      'the team chat, not a team thread, as it is the private chat of another agent',
      ChatScope.private(MILO.id),
      { kind: 'main' },
      { kind: 'main' },
    ],
  ])(
    'asks and tells the agent of the end of its task in %s',
    async (_, scope, asked, ends) => {
      const { asks, questions, request, stored } = questionsOf(
        'waiting',
        TEAM_ID,
        chatIn(scope),
      );

      await asks();
      await questions.onEnded(
        partial<TaskEndingReported>({
          taskId: stored().id,
          ending: partial<TaskEnding>({ state: 'completed' }),
          at: START,
        }),
      );

      expect(request.mock.calls.map(([each]) => each)).toMatchObject([
        { place: asked, cause: { kind: 'task-asked' } },
        { place: ends, cause: { kind: 'task-ended' } },
      ]);
    },
  );

  it.each([
    ['waiting', false],
    ['at-ceiling', true],
  ] as const)(
    'keeps in the thread whether the agent missed the end of the task: %s, %s',
    async (answer, missed) => {
      const { questions, stored, origin } = questionsOf(
        answer === 'waiting' ? answer : { refused: answer },
        TEAM_ID,
        chatIn(THREAD),
      );

      await questions.onEnded(
        partial<TaskEndingReported>({
          taskId: stored().id,
          ending: partial<TaskEnding>({ state: 'completed' }),
          at: START,
        }),
      );

      expect(origin()?.missedWakeUp).toBe(missed);
    },
  );

  it('wakes the default agent of a line for a question, and not for the end of the task', async () => {
    const { asks, questions, request, stored } = questionsOf(
      'waiting',
      TEAM_ID,
      null,
      false,
      true,
    );

    await asks();
    await questions.onEnded(
      partial<TaskEndingReported>({
        taskId: stored().id,
        ending: partial<TaskEnding>({ state: 'completed' }),
        at: START,
      }),
    );

    expect(request.mock.calls.map(([each]) => each.cause.kind)).toEqual([
      'task-asked',
    ]);
  });

  it('tells the default agent of a line the title of a task that a person opened', async () => {
    const { changes, chat } = questionsOf(
      'waiting',
      TEAM_ID,
      null,
      false,
      true,
    );

    await changes((task) => task.runStoppedByAPerson(START));

    expect(lastOf(chat().messages)?.body.value).toContain('Fix the login');
  });

  it('tells the default agent of a line what a person answered, without the title where text from outside led to the task', async () => {
    const { changes, chat } = questionsOf('waiting', TEAM_ID, null, true, true);

    await changes((task) =>
      task.answerAs(
        actingAs(PEOPLE.maya),
        NotePosition.of(0),
        by('The users table.'),
      ),
    );

    const told = lastOf(chat().messages)?.body.value;

    expect(told).toContain('The users table.');
    expect(told).toContain('task_1');
    expect(told).not.toContain('Fix the login');
  });

  it('tells the default agent of a line that a person stopped the run, without what the task says where text from outside led to it', async () => {
    const { changes, chat } = questionsOf('waiting', TEAM_ID, null, true, true);

    await changes((task) => task.runStoppedByAPerson(START));

    const told = lastOf(chat().messages)?.body.value;

    expect(told).toContain('task_1');
    expect(told).not.toMatch(/Which table|login|People read this/);
  });

  it('tells the thread of a task, not the team chat, what a person answered', async () => {
    const { changes, chat, origin } = questionsOf(
      'waiting',
      TEAM_ID,
      chatIn(THREAD),
    );

    await changes((task) =>
      task.answerAs(
        actingAs(PEOPLE.maya),
        NotePosition.of(0),
        by('The users table.'),
      ),
    );

    expect(lastOf(origin()?.messages ?? [])?.body.value).toContain(
      'The users table.',
    );
    expect(chat().messages.map((each) => each.kind)).toEqual(['greeting']);
  });

  it.each([
    ['in the thread of its task', THREAD, { kind: 'thread', chatId: 'chat_2' }],
    [
      'in its team chat, not in a private chat',
      ChatScope.private(JUNO),
      { kind: 'main' },
    ],
  ])('wakes a tagged agent %s', async (_, scope, place) => {
    const { changes, request } = questionsOf('waiting', TEAM_ID, chatIn(scope));

    await changes(tagging(SpeakingAgent.of({ id: JUNO.value, name: 'Juno' })));

    expect(request.mock.calls[0]?.[0]).toMatchObject({
      place,
      cause: { kind: 'task-tagged' },
    });
  });

  it.each([
    ['heard', false],
    // Its next run would read it.
    ['still has to read', true],
  ])(
    'asks in a thread of its own and tags in the team chat, not in a thread that %s only text from outside, so that the agent can answer',
    async (_, wakes) => {
      const { asks, changes, request } = questionsOf(
        'waiting',
        TEAM_ID,
        chatIn(THREAD).heard({
          task: TaskId.of('task_9'),
          body: ChatMessageBody.of('A reviewer from outside commented.'),
          at: START,
          wakes,
          fromOutside: true,
        }),
      );

      await asks();
      await changes(
        tagging(SpeakingAgent.of({ id: JUNO.value, name: 'Juno' })),
      );

      expect(request.mock.calls.map(([each]) => each.place)).toEqual([
        { kind: 'question', question: 'task_1:0' },
        { kind: 'main' },
      ]);
    },
  );

  it('leaves the question to people when the agent cannot start', async () => {
    const { asks, stored } = questionsOf({ refused: 'paused' });

    await asks();

    expect(stored().firstResponder).toBeNull();
    expect(stored().waitsOnAQuestion).toBe(true);
  });

  it('leaves the question to people when its wake-up ends without an answer', async () => {
    const { questions, stored } = questionsOf();

    await questions.wakeUpOver(
      JUNO,
      [
        { kind: 'routine', key: 'routine:routine_1:1' },
        { kind: 'task-asked', key: 'task-asked:task_1:4' },
        { kind: 'task-asked' },
      ],
      'said-nothing',
    );

    expect(stored().firstResponder).not.toBeNull();

    await questions.wakeUpOver(
      JUNO,
      [{ kind: 'task-asked', key: 'task-asked:task_1:0' }],
      'said-nothing',
    );

    expect(stored().firstResponder).toBeNull();
  });

  it('leaves the question with the agent that took it over when the wake-up of the one before it ends', async () => {
    const { changes, questions, stored } = questionsOf();
    const causes = [{ kind: 'task-asked', key: 'task-asked:task_1:0' }];

    await changes((task) =>
      tagging(MILO)(task).takenOver({
        ...by('I take it.'),
        voice: Voice.agent(MILO),
      }),
    );
    await questions.wakeUpOver(JUNO, causes, 'said-nothing');

    expect(stored().firstResponder?.is(MILO.id)).toBe(true);

    await questions.wakeUpOver(MILO.id, causes, 'said-nothing');

    expect(stored().firstResponder).toBeNull();
  });

  it('leaves the question with the agent that took it over when the one before it cannot start', async () => {
    const { asks, changes, stored } = questionsOf({ refused: 'paused' });

    await changes((task) =>
      tagging(MILO)(task).takenOver({
        ...by('I take it.'),
        voice: Voice.agent(MILO),
      }),
    );
    await asks();

    expect(stored().firstResponder?.is(MILO.id)).toBe(true);
  });

  it('asks the agent once more when its run failed, says so, and never a third time', async () => {
    const { asks, mayFollow, questions, request, stored } = questionsOf();
    const over = (key: string) =>
      questions.wakeUpOver(
        JUNO,
        [{ kind: 'task-asked', key }],
        'run-failed',
        RUN,
      );

    mayFollow.mockResolvedValue(true);
    await asks();
    await over('task-asked:task_1:0');

    const [first, second] = request.mock.calls.map(([{ cause }]) => cause);

    expect(second).toMatchObject({
      kind: 'task-asked',
      key: 'task-asked:task_1:0:2',
      subject: first.subject,
    });
    expect(second.instruction).toContain('This is your second run');
    expect(second.instruction).toContain('at 09:15 UTC');
    expect(second.instruction).toContain('Which table?');
    expect(first.instruction).not.toContain('second run');
    expect(stored().firstResponder).not.toBeNull();

    await over('task-asked:task_1:0:2');

    expect(request).toHaveBeenCalledTimes(2);
    expect(stored().firstResponder).toBeNull();
  });

  it.each<LeftBecause>(['too-late', 'stopped', 'said-nothing'])(
    'does not ask again after a run that is over for another reason: %s',
    async (because) => {
      const { mayFollow, questions, request, stored } = questionsOf();

      mayFollow.mockResolvedValue(true);
      await questions.wakeUpOver(
        JUNO,
        [{ kind: 'task-asked', key: 'task-asked:task_1:0' }],
        because,
        RUN,
      );

      expect(request).not.toHaveBeenCalled();
      expect(stored().firstResponder).toBeNull();
    },
  );

  it.each<[string, LeftBecause | null, string]>([
    ['is refused as the agent is paused', 'paused', 'run-failed'],
    ['is refused at the ceiling', 'at-ceiling', 'run-failed'],
    ['goes with the agent', 'agent-gone', 'run-failed'],
    ['lapses', 'run-failed', 'run-failed'],
    ['takes too long', 'too-late', 'too-late'],
  ])(
    'says why people get the question when the second try %s',
    async (_name, because, why) => {
      const { questions, stored } = questionsOf();

      await questions.wakeUpOver(
        JUNO,
        [{ kind: 'task-asked', key: 'task-asked:task_1:0:2' }],
        because,
      );

      expect(
        stored()
          .pullEvents()
          .flatMap((each) =>
            each instanceof TaskAskLeftToPeople ? [each.because] : [],
          ),
      ).toEqual([why]);
    },
  );

  it('leaves a question that is overdue to people', async () => {
    const { questions, stored } = questionsOf();

    await questions.leaveOverdue();

    expect(stored().firstResponder).toBeNull();
  });

  it('starts the station again with the answer of the agent', async () => {
    const { questions, stored } = questionsOf();

    await questions.answer(
      JUNO,
      stored().id,
      'The users table.',
      'answer',
      RUN,
      HERE,
    );

    expect(stored().currentRunId).toEqual(RunId.of('run_2'));
    expect(stored().waitsOnAQuestion).toBe(false);
  });

  it('wakes each agent that a person tagged, and tells it about the other one', async () => {
    const { changes, request } = questionsOf();

    await changes(tagging(MILO, SCOUT));

    const [first, second] = request.mock.calls.map(([each]) => each);

    expect(first).toMatchObject({
      agentId: MILO.id,
      cause: { kind: 'task-tagged', key: 'task-tagged:task_1:1:agent_milo' },
    });
    expect(first.cause.instruction).toContain('What would you do?');
    expect(first.cause.instruction).toContain('Which table?');
    expect(first.cause.instruction).toContain('You were named first');
    expect(second.cause.instruction).toContain('Only add what you know');
  });

  it('has what the run says marked before the task keeps it', async () => {
    const { questions, stored, markReply } = questionsOf();
    const asked = stored();

    markReply.mockImplementation(async () => {
      expect(stored()).toBe(asked);
    });
    await questions.answer(
      JUNO,
      asked.id,
      'I take it.',
      'take-over',
      RUN,
      HERE,
    );

    expect(markReply.mock.calls).toEqual([[RUN, asked, 'take-over']]);
    expect(stored()).not.toBe(asked);
  });

  it('takes no answer from the thread of a question once the task asks a newer one', async () => {
    const { changes, markReply, questions, stored } = questionsOf();
    const threadFor = (ask: NotePosition) =>
      Chat.openThread({
        id: ChatId.of('thread_1'),
        workspaceId: LINE.workspaceId,
        teamId: TEAM_ID,
        agent: JUNO,
        question: TaskQuestion.of(stored().id, ask),
        title: ChatTitle.of('Which table?'),
        now: START,
      });
    const older = present(stored().pendingAsk).position;
    const says = (from: Chat, how: AnswerWay) =>
      questions.answer(JUNO, stored().id, 'Users.', how, RUN, from);

    // Maya answers, and the station asks something else.
    await changes((task) =>
      task.answerAs(actingAs(PEOPLE.maya), older, by('Users.')).askedAbout(
        {
          line: LINE,
          body: TaskNoteBody.of('Which column?'),
          at: START,
          voice: Voice.station(),
        },
        null,
      ),
    );

    const newer = present(stored().pendingAsk).position;
    const before = stored();

    expect(newer.equals(older)).toBe(false);
    await expect(says(threadFor(older), 'answer')).rejects.toThrow(
      'no longer asks the question that this conversation is for',
    );
    expect(stored()).toBe(before);
    expect(markReply).not.toHaveBeenCalled();

    // What it says there on the older one is a note, and Juno keeps the newer one.
    expect(await says(threadFor(older), 'pass-on')).toBe('pass-on');
    expect(stored().notes).toHaveLength(before.notes.length + 1);
    expect(stored().firstResponder).toBe(before.firstResponder);
    expect(
      stored()
        .pullEvents()
        .filter((event) => event instanceof TaskAskLeftToPeople),
    ).toEqual([]);

    expect(await says(threadFor(newer), 'answer')).toBe('answer');
  });

  it('wakes nobody whom an agent names in its reply', async () => {
    const { questions, request, changes, stored } = questionsOf();

    await questions.answer(
      JUNO,
      stored().id,
      'Ask @Milo.',
      'pass-on',
      RUN,
      HERE,
    );
    await changes((task) => task);

    expect(lastOf(stored().notes)?.body.value).toBe('Ask @Milo.');
    expect(lastOf(stored().notes)?.tagged).toEqual([]);
    expect(request).not.toHaveBeenCalled();
  });

  // It said nothing about the question, was tagged for it at 9:10, and took the task over.
  const handedBack = async () => {
    const all = questionsOf();
    const { asks, at, changes, closings, questions } = all;
    const asked = [{ kind: 'task-asked', key: 'task-asked:task_1:0' }];

    await asks();
    at(new Date(+START + 5 * 60_000));
    await questions.wakeUpOver(JUNO, asked, 'said-nothing', RUN);
    closings.set('task-asked:task_1:0', new Date(+START + 5 * 60_000));
    closings.set('task-asked:task_1:0:2', null);
    await changes((task) =>
      tagging(SpeakingAgent.of({ id: JUNO.value, name: 'Juno' }))(task),
    );

    const tag = all.request.mock.lastCall?.[0].cause.key ?? '';

    at(new Date(+START + 10 * 60_000));
    await questions.answer(
      JUNO,
      TaskId.of('task_1'),
      'I take it.',
      'take-over',
      RUN,
      HERE,
    );

    return { ...all, asked, tagged: [{ kind: 'task-tagged', key: tag }] };
  };

  it('leaves a question that a person handed back to people when the run of the tag ends', async () => {
    const { questions, request, stored, tagged } = await handedBack();

    expect(stored().firstResponder).not.toBeNull();

    await questions.wakeUpOver(JUNO, tagged, 'said-nothing', RUN);

    expect(stored().firstResponder).toBeNull();
    // For the question, and for the tag.
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each<[string, Date | null | undefined]>([
    ['that never woke it', null],
    ['whose wake-up still waits or runs', undefined],
    [
      'whose wake-up came after it took the task over',
      new Date(+START + 11 * 60_000),
    ],
  ])(
    'leaves a question with the agent %s when the run of the tag ends',
    async (_name, closing) => {
      const { closings, questions, stored, tagged } = await handedBack();

      if (closing === undefined) {
        closings.delete('task-asked:task_1:0');
      } else {
        closings.set('task-asked:task_1:0', closing);
      }

      await questions.wakeUpOver(JUNO, tagged, 'said-nothing', RUN);

      expect(stored().firstResponder).not.toBeNull();
    },
  );

  it('leaves a question alone that changed hands while it looked', async () => {
    const { changes, closings, questions, stored, tagged } = await handedBack();
    const get = closings.get.bind(closings);
    let turn = stored().firstResponder;

    vi.spyOn(closings, 'get').mockImplementation((key) => {
      if (key === 'task-asked:task_1:0:2') {
        // People had it, and a person handed it back once more.
        const later = {
          ...by('Juno, please take it.'),
          at: new Date(+START + 11 * 60_000),
        };
        const juno = SpeakingAgent.of({ id: JUNO.value, name: 'Juno' });
        void changes((task) =>
          task
            .leftToPeople(null, later.at, 'stopped')
            .tagAgents(
              [juno],
              later,
              actingAs(PEOPLE.maya),
              TeamMembers.of([PEOPLE.maya]),
            )
            .takenOver({ ...later, voice: Voice.agent(juno) }),
        );
        turn = stored().firstResponder;
      }

      return get(key);
    });
    await questions.wakeUpOver(JUNO, tagged, 'said-nothing', RUN);

    expect(turn).not.toBeNull();
    expect(stored().firstResponder).toBe(turn);
  });

  it('leaves it with the agent when its wake-up was refused before a person handed it back', async () => {
    const { asks, questions, request, stored, tagged } = await handedBack();

    request.mockResolvedValue({ refused: null });
    await asks();

    expect(stored().firstResponder).not.toBeNull();

    await questions.wakeUpOver(JUNO, tagged, 'said-nothing', RUN);

    expect(stored().firstResponder).toBeNull();
  });

  it('leaves it with the agent while its second try still waits', async () => {
    const { closings, questions, stored, tagged } = await handedBack();

    closings.delete('task-asked:task_1:0:2');
    await questions.wakeUpOver(JUNO, tagged, 'said-nothing', RUN);

    expect(stored().firstResponder).not.toBeNull();
  });

  it('leaves it with the agent when the run of the tag was over before', async () => {
    const { closings, questions, stored, tagged } = await handedBack();

    closings.set(tagged[0]?.key ?? '', new Date(+START + 9 * 60_000));
    await questions.wakeUpOver(JUNO, tagged, 'said-nothing', RUN);

    expect(stored().firstResponder).not.toBeNull();
  });

  it('hears nothing new about a handed back question from the end of an earlier run', async () => {
    const { asked, mayFollow, questions, request, stored } = await handedBack();

    mayFollow.mockResolvedValue(true);
    await questions.wakeUpOver(JUNO, asked, 'run-failed', RUN);

    expect(stored().firstResponder).not.toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('shows people when a tagged agent said nothing', async () => {
    const { changes, stored } = questionsOf({ refused: 'paused' });

    await changes(tagging(MILO));

    expect(lastOf(stored().notes)).toMatchObject({
      form: 'agent-talk',
      voice: { agent: MILO },
    });
    expect(stored().waitsOnAQuestion).toBe(true);
  });

  it('gives the agent a copy of what a person answered, and starts no run', async () => {
    const { changes, chat, request } = questionsOf();

    await changes((task) =>
      task.answerAs(
        actingAs(PEOPLE.maya),
        NotePosition.of(0),
        by('The accounts table.'),
      ),
    );

    expect(lastOf(chat().messages)).toMatchObject({ kind: 'noted' });
    expect(lastOf(chat().messages)?.body.value).toContain(
      'The accounts table.',
    );
    expect(request).not.toHaveBeenCalled();
  });

  it('tells the agent that a person stopped the run of its task, and starts no run', async () => {
    const { changes, chat, request, questions, stored, markReply } =
      questionsOf();
    const before = chat().messages.length;

    await changes((task) => task.runStoppedByAPerson(START));

    expect(chat().messages).toHaveLength(before + 1);
    expect(lastOf(chat().messages)?.body.value).toBe(
      'A person stopped the run of your task “Fix the login” (task_1). Only a person can let the task go on now, so don’t answer it unless somebody tags you there. If you know something that helps them, use answer-task with --how pass-on. People read this on the task:\n\nWhich table?',
    );
    expect(request).not.toHaveBeenCalled();
    await expect(
      questions.answer(
        JUNO,
        stored().id,
        'The users table.',
        'answer',
        RUN,
        HERE,
      ),
    ).rejects.toThrow(/A person stopped its run/);
    expect(markReply).not.toHaveBeenCalled();
  });

  it('keeps a late answer as advice, says so, and starts no run', async () => {
    const { questions, stored, at } = questionsOf();

    at(new Date(+START + FIRST_RESPONSE_MS));

    expect(
      await questions.answer(
        JUNO,
        stored().id,
        'The users table.',
        'answer',
        RUN,
        HERE,
      ),
    ).toBe('late');
    expect(stored().waitsOnAQuestion).toBe(true);
    expect(stored().firstResponder).toBeNull();
    expect(stored().running).toBe(false);
    expect(lastOf(stored().notes)).toMatchObject({
      form: 'agent-talk',
      body: { value: 'The users table.' },
    });
  });

  it('takes a take-over that comes after the 15 minutes for one, not for a late answer', async () => {
    const { questions, stored, at } = questionsOf();

    at(new Date(+START + FIRST_RESPONSE_MS));

    expect(
      await questions.answer(
        JUNO,
        stored().id,
        'I take it.',
        'take-over',
        RUN,
        HERE,
      ),
    ).toBe('take-over');
    expect(stored().waitsOnAQuestion).toBe(true);
    expect(stored().firstResponder).toBeNull();
  });

  it('takes an answer in the last moment, though the timer has not run', async () => {
    const { questions, stored, at } = questionsOf();

    at(new Date(+START + FIRST_RESPONSE_MS - 1));

    expect(
      await questions.answer(
        JUNO,
        stored().id,
        'The users table.',
        'answer',
        RUN,
        HERE,
      ),
    ).toBe('answer');
    expect(stored().waitsOnAQuestion).toBe(false);
  });

  it('keeps an agent away from the tasks of another team', async () => {
    const { questions, stored } = questionsOf(
      'waiting',
      TeamId.of('team_other'),
    );

    await expect(
      questions.answer(
        JUNO,
        stored().id,
        'The users table.',
        'answer',
        RUN,
        HERE,
      ),
    ).rejects.toThrow(/task_1/);
  });

  it('says to a tagged agent who tagged it', async () => {
    const { changes, request } = questionsOf();

    await changes(tagging(MILO));

    expect(request.mock.calls[0]?.[0].cause.instruction).toContain(
      'Maya tagged you on task task_1.',
    );
  });

  describe('tells a tagged agent how to reply', () => {
    const toldOn = async (before: (task: Task) => Task): Promise<string> => {
      const { changes, request } = questionsOf();

      await changes((task) => tagging(MILO)(before(task)));

      return request.mock.calls[0]?.[0].cause.instruction ?? '';
    };
    const answered = (task: Task): Task =>
      task.answerAs(
        actingAs(PEOPLE.maya),
        NotePosition.of(0),
        by('The accounts table.'),
      );

    const completed = (task: Task): Task =>
      task.moveTo(LINE, LINE.completed.id, TaskRank.of('m'), by('Done.'), {
        mover: PEOPLE.maya,
      });

    it('with an answer or with advice while the task asks something', async () => {
      const told = await toldOn((task) => task);

      expect(told).toContain('--how answer');
      expect(told).toContain('--how pass-on');
    });

    it('without an answer when the task waits on no question', async () => {
      const told = await toldOn(answered);

      expect(told).toContain(
        'no question that you can answer, so use --how pass-on',
      );
      expect(told).not.toContain('waits for an answer');
      expect(told).not.toContain('--how answer');
    });

    it('with an answer after a person stopped the run, as the tag comes later', async () => {
      const told = await toldOn((task) => task.runStoppedByAPerson(START));

      expect(told).toContain('--how answer');
    });

    it('with words only when the task is completed', async () => {
      const told = await toldOn((task) => completed(answered(task)));

      expect(told).toContain('is completed, so use --how pass-on');
      expect(told).not.toContain('--how take-over');
    });
  });

  it('says to an agent who corrected it', async () => {
    const { changes, chat } = questionsOf();

    await changes((task) =>
      task
        .answeredByAgent({
          ...by('The users table.'),
          voice: Voice.agent(
            SpeakingAgent.of({ id: JUNO.value, name: 'Juno' }),
          ),
        })
        .corrected(
          by('No, the accounts table.'),
          actingAs(PEOPLE.maya),
          TeamMembers.of([PEOPLE.maya]),
        ),
    );

    expect(lastOf(chat().messages)?.body.value).toBe(
      'Maya corrected your answer on the task “Fix the login” (task_1):\n\nNo, the accounts table.',
    );
  });
});
