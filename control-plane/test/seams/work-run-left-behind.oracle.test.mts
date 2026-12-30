// Juno works on the questions of two tasks. Is its run stuck, or did it already get somewhere?
//
//   nothing    // → stuck: a question is open, and nothing is left of the run
//   it answers one of them    // → stuck: the other one is open. Once both are answered it is not
//   it passes one of them on, takes one over, or answers another task    // → not stuck: people read that
//   an earlier run passed them on, or it answers after the 15 minutes    // → not stuck: people have its words
//   the 15 minutes are over, and it said nothing    // → stuck, though people have the questions
//   it pushes, publishes an artifact, starts a task, or asks a person to approve a call    // → not stuck
//   a tool call was sent, and nobody heard of its end    // → not stuck: it may have done something
//   a tool call was turned down before it did anything    // → stuck
//   a person writes to it, and it takes that up    // → not stuck: that person waits for it
//   another run pushes    // → stuck
import type { TeamAgent } from '@agents/application/ports/agents.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { InMemoryEffects } from '@shared-kernel/application/ports/effects.fake-spec';
import type { Effect } from '@shared-kernel/application/ports/effects.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import { keyOf, secondKeyOf } from '@work/application/services/question-key';
import { RunEffectScopes } from '@work/application/services/run-effect-scopes';
import { tracesOver } from '@work/application/services/run-traces.fake-spec';
import {
  aChatDispatch,
  aTaskDispatch,
  dispatchesOf,
} from '@work/application/services/run-works.fake-spec';
import {
  type AnswerWay,
  TaskQuestions,
} from '@work/application/services/task-questions.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import {
  actingAs,
  LINE,
  PEOPLE,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { InvalidTaskTransitionError } from '@work/domain/exceptions/invalid-task-transition.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { ChatWakeUp } from '@work/domain/value-objects/chat-wake-up.vo';
import { FIRST_RESPONSE_MS } from '@work/domain/value-objects/first-responder.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { QuestionRuns } from '@work/infrastructure/acl/question-runs.adapter';

import { noting, saying, seen, sequences } from './histories';

const ACTS = [
  'answers the first task',
  'answers the second task',
  'has the first task ask something else',
  'passes the first question on',
  'takes the first task over',
  'answers a task that did not wake it',
  'had passed the first question on in another run',
  'reads what another agent tells people on the first task',
  'lets the 15 minutes pass',
  'starts a task',
  'sends a tool call that nobody hears the end of',
  'has a tool call turned down',
  'pushes',
  'publishes an artifact',
  'asks for an approval',
  'takes up what a person wrote',
  'does not take up what a person wrote',
  'sees another run push',
] as const;

type Act = (typeof ACTS)[number];

const PLACES = ['its main chat', 'a chat that is gone', 'a task'] as const;

type Place = (typeof PLACES)[number];

interface History {
  readonly place: Place;
  readonly acts: readonly Act[];
  // Whether the run is the second one for its questions, after the first one failed.
  readonly isSecondTry?: true;
}

const HISTORIES: readonly History[] = [
  ...sequences(ACTS, 3).map((acts) => ({
    place: 'its main chat' as const,
    acts,
  })),
  ...PLACES.flatMap((place) =>
    sequences(ACTS, 1).map((acts) => ({ place, acts })),
  ),
  ...sequences(ACTS, 2).map((acts) => ({
    place: 'its main chat' as const,
    acts,
    isSecondTry: true as const,
  })),
];

// ---- Whether it must be stuck ----

const LASTS: ReadonlySet<Act> = new Set([
  'passes the first question on',
  'takes the first task over',
  'answers a task that did not wake it',
  'starts a task',
  'sends a tool call that nobody hears the end of',
  'pushes',
  'publishes an artifact',
  'asks for an approval',
  'takes up what a person wrote',
]);

interface Question {
  // The one that woke the run, one that came after it, or none.
  readonly asks: 'the first' | 'a later one' | 'nothing';
  readonly isWith: 'the agent' | 'people';
  // The agent said something while people had it, or passed it on.
  readonly isToldToPeople: boolean;
}

const ASKED: Question = {
  asks: 'the first',
  isWith: 'the agent',
  isToldToPeople: false,
};

const mustBeStuck = ({ place, acts }: History): boolean => {
  let first = ASKED;
  let second = ASKED;
  let leftSomething = false;

  // An answer that comes too late is advice for people.
  const answered = (question: Question): Question =>
    question.asks === 'nothing' || question.isWith === 'the agent'
      ? { ...question, asks: 'nothing' }
      : { ...question, isToldToPeople: true };

  for (const act of acts) {
    leftSomething ||= LASTS.has(act);

    if (act === 'answers the first task') {
      // By now the task asks something that did not wake this run.
      leftSomething ||= first.asks === 'a later one';
      first = answered(first);
    } else if (act === 'answers the second task') {
      second = answered(second);
    } else if (act === 'has the first task ask something else') {
      first = { ...ASKED, asks: 'a later one' };
    } else if (act === 'had passed the first question on in another run') {
      first = { ...first, isWith: 'people', isToldToPeople: true };
    } else if (
      act === 'reads what another agent tells people on the first task'
    ) {
      // People have it now, with the words of somebody else.
      first = { ...first, isWith: 'people' };
    } else if (act === 'lets the 15 minutes pass') {
      first = { ...first, isWith: 'people' };
      second = { ...second, isWith: 'people' };
    }
  }

  const isOpen = [first, second].some(
    ({ asks, isWith, isToldToPeople }) =>
      asks === 'the first' && !(isWith === 'people' && isToldToPeople),
  );

  return isOpen && place === 'its main chat' && !leftSomething;
};

// ---- Whether it is stuck ----

const NOW = new Date('2027-01-05T09:00:00.000Z');
const RUN = RunId.of('run_1');
const ANOTHER = RunId.of('run_12');
const GREETING = RunId.of('run_0');
const ADA = UserId.of('ada');
const JUNO = SpeakingAgent.of({ id: 'agent_1', name: 'Juno' });
const MILO = SpeakingAgent.of({ id: 'agent_2', name: 'Milo' });

const askedOf = (task: Task, words: string, at: Date): Task =>
  task.askedAbout(
    {
      line: LINE,
      body: TaskNoteBody.of(words),
      at,
      voice: Voice.station(),
    },
    task.currentRunId,
  );

const startedByJuno = (id: string): Task =>
  askedOf(
    Task.add({
      line: LINE,
      at: (LINE.stations.find((each) => each.harness) ?? LINE.backlog).id,
      title: TaskTitle.of('Fix the build'),
      rank: TaskRank.of('i'),
      startedByAgent: AgentStart.onItsOwn(JUNO),
      now: NOW,
      newId: () => id,
    }),
    'Which table?',
    NOW,
  );

const questionOf = (
  task: Task,
  { isSecondTry }: Pick<History, 'isSecondTry'>,
): string => {
  if (!task.pendingAsk) {
    throw new Error(`Task ${task.id.value} asks nothing`);
  }

  return (isSecondTry ? secondKeyOf : keyOf)(task.id, task.pendingAsk.position);
};

// Juno answered an earlier question of the second task. That says nothing about the one that it asks now.
const TASKS = ['task_1', 'task_2', 'task_3'].map((id) => {
  const task = startedByJuno(id);

  return id === 'task_2'
    ? askedOf(
        task.answeredByAgent({
          line: LINE,
          body: TaskNoteBody.of('The orders table.'),
          at: NOW,
          voice: Voice.agent(JUNO),
        }),
        'Which index?',
        NOW,
      )
    : task;
});
const [FIRST, SECOND, THIRD] = ['task_1', 'task_2', 'task_3'].map((id) =>
  TaskId.of(id),
);

const setup = ChatSetup.of({
  harness: HarnessId.of('claude-code'),
  model: null,
  effort: null,
  repositories: [],
});

const wokenChat = (questions: readonly string[]): Chat =>
  Chat.openMain({
    workspaceId: LINE.workspaceId,
    teamId: TEAM_ID,
    agent: JUNO.id,
    title: ChatTitle.of('Juno'),
    now: NOW,
    newId: () => 'chat_1',
  })
    // It introduces itself first.
    .assignRun(GREETING, NOW, setup)
    .runEnded(GREETING, {
      session: HarnessSession.of('session_0'),
      claimedBy: null,
      lastWordsAt: null,
      endedAt: NOW,
    })
    .chat.woken(
      ChatWakeUp.of({
        reference: 'wake_1',
        trust: 'internal',
        causes: questions.map((key) => ({
          kind: 'task-asked',
          key,
          subject: 'Fix the build',
          instruction: null,
          late: false,
          happened: null,
        })),
      }),
      NOW,
    )
    .assignRun(RUN, NOW, setup);

const calls = (run: RunId, tool: string): Effect => ({
  scope: RunEffectScopes.ofTool(run, Tool.of(tool)),
  key: null,
  request: { tool },
});

const isStuck = async (
  { place, acts, isSecondTry }: History,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> => {
  const asked = TASKS.slice(0, 2).map((task) =>
    questionOf(task, { isSecondTry }),
  );
  let chat = wokenChat(asked);
  const effects = new InMemoryEffects();
  const tasks = new Map(TASKS.map((task) => [task.id.value, task]));
  let now = NOW;
  const traces = tracesOver(
    effects,
    dispatchesOf(
      place === 'a task'
        ? aTaskDispatch(RUN, FIRST, StationId.of('build'))
        : aChatDispatch(RUN, chat.id),
    ),
    {
      find: async (id: ChatId) =>
        place !== 'a chat that is gone' && id.equals(chat.id) ? chat : null,
    },
  );
  const store = partial<TaskRepository>({
    find: async (id) => tasks.get(id.value) ?? null,
    save: async (task) => {
      tasks.set(task.id.value, task);
    },
    withAgentAnswerDueBefore: async (before) =>
      [...tasks.values()].filter(
        ({ firstResponder }) => firstResponder?.isOver(before) ?? false,
      ),
  });
  const runs = new QuestionRuns(store, traces);
  const questions = new TaskQuestions(
    store,
    partial<ChatRepository>({}),
    partial<LineMapsPort>({ findByStation: async () => LINE }),
    agentsOf(
      [JUNO, MILO].map(({ id, name }) =>
        partial<TeamAgent>({ id, teamId: TEAM_ID, name }),
      ),
    ),
    partial<WakeUpsPort>({}),
    partial<TaskDispatching>({ runIdFor: async () => RunId.of('run_9') }),
    { inTransaction: (work) => work() },
    { now: () => now, sleep: async () => {} },
    partial<PersonReaderPort>({}),
    traces,
    { mayFollow: async () => false },
  );

  // As the call of the tool is: known before it is made, and let go of when the task refuses it.
  const says = async (
    task: TaskId,
    how: AnswerWay,
    run: RunId = RUN,
    agent: SpeakingAgent = JUNO,
  ): Promise<void> => {
    const call = { ...calls(run, 'answer-task'), request: [task.value, how] };

    await effects.claim(call);

    try {
      await effects.settle(
        call,
        await questions.answer(
          agent.id,
          task,
          'The users table.',
          how,
          run,
          chat,
        ),
      );
    } catch (error) {
      if (!(error instanceof InvalidTaskTransitionError)) {
        throw error;
      }

      await effects.release(call);
    }
  };

  const writes = (): void => {
    chat = chat.addMessage({
      by: ADA,
      body: ChatMessageBody.of('Wait.'),
      at: NOW,
    });
  };

  const DOES: Readonly<Record<Act, () => Promise<unknown> | void>> = {
    'answers the first task': () => says(FIRST, 'answer'),
    'answers the second task': () => says(SECOND, 'answer'),
    'has the first task ask something else': async () => {
      const task = present(await store.find(FIRST));
      const open = task.pendingAsk && task.openConversation;
      // A person answers what it still asks.
      const answered = open
        ? task.answerAs(actingAs(PEOPLE.maya), open.from, {
            line: LINE,
            body: TaskNoteBody.of('The accounts table.'),
            at: now,
            voice: Voice.person(PEOPLE.maya),
          })
        : task;

      await store.save(askedOf(answered, 'And which column?', now));
    },
    'passes the first question on': () => says(FIRST, 'pass-on'),
    'takes the first task over': () => says(FIRST, 'take-over'),
    'answers a task that did not wake it': () => says(THIRD, 'answer'),
    'had passed the first question on in another run': () =>
      says(FIRST, 'pass-on', ANOTHER),
    'reads what another agent tells people on the first task': async () => {
      const task = present(await store.find(FIRST));

      // Only an agent that somebody tagged may speak there.
      await store.save(
        task.tagAgents(
          [MILO],
          {
            line: LINE,
            body: TaskNoteBody.of('@Milo what do you think?'),
            at: now,
            voice: Voice.person(PEOPLE.maya),
          },
          actingAs(PEOPLE.maya),
          TeamMembers.of([PEOPLE.maya]),
        ),
      );
      await says(FIRST, 'pass-on', ANOTHER, MILO);

      const { notes } = present(await store.find(FIRST));

      if (!notes.some(({ voice }) => voice.agent?.id.equals(MILO.id))) {
        throw new Error('Milo said nothing');
      }
    },
    'lets the 15 minutes pass': () => {
      now = new Date(now.getTime() + FIRST_RESPONSE_MS);

      return questions.leaveOverdue();
    },
    'starts a task': async () => {
      await effects.claim(calls(RUN, 'start-task'));
      await effects.settle(calls(RUN, 'start-task'), 'task_9');
    },
    'sends a tool call that nobody hears the end of': () =>
      effects.claim(calls(RUN, 'linear.comment')),
    'has a tool call turned down': async () => {
      await effects.claim(calls(RUN, 'update-notebook'));
      await effects.release(calls(RUN, 'update-notebook'));
    },
    pushes: () => traces.mark(RUN, 'push'),
    'publishes an artifact': () => traces.mark(RUN, 'artifact'),
    'asks for an approval': () => {
      chat = chat.clearFor({
        subject: ApprovalSubject.toolCall(
          ToolCall.of(Tool.of('linear.comment'), ToolInputs.of({})),
        ),
        needed: ApprovalNeeded.of('linear.comment', 'It posts publicly.'),
        body: ChatMessageBody.of('May I comment?'),
        intent: null,
        by: RUN,
        at: NOW,
      }).chat;
    },
    'takes up what a person wrote': () => {
      writes();
      chat = chat.acknowledgeUpTo(
        RUN,
        MessagePosition.of(chat.messages.length - 1),
        NOW,
      );
    },
    'does not take up what a person wrote': writes,
    'sees another run push': () => traces.mark(ANOTHER, 'push'),
  };

  for (const act of acts) {
    await DOES[act]();
  }

  observe('stuck', await runs.isStuck(JUNO.id, RUN, asked));
};

oracleProperty({
  id: 'work-run-left-behind',
  law: {
    statement:
      'The run of an agent is stuck on questions of tasks while at least one of them still waits for that agent and the run left nothing behind. A question waits no more once it is answered, once the task asks something else, and once people have it together with words of the agent on it, as after it passed the question on or answered too late. One that people have because the time is over still waits for it. The run left something behind when it sent a tool call that may have changed anything other than its answer to one of its questions, passed a question on, took a task over, answered a task that did not wake it, pushed, published an artifact, asked a person to approve a call, or took up what a person wrote. In doubt it did: so did one whose chat is gone or that works for no chat, and one with a tool call that nobody heard the end of. What another run did does not count. All that holds at the second try of a question as at the first.',
    authority:
      "The plan of the owner for reliable agents, part 5: 'did this run leave anything behind: yes for an effect other than answer-task, a push, an approval or connection it asked for, an artifact; in doubt yes.' The coordinator, on its review: 'Ignore only an answer to one of the own questions of the run; count pass-on and take-over as acts. A question that the agent already passed on is with people.'",
    limits:
      'What a shell command of the run sent somewhere by itself is seen by nobody. That a push and an artifact are marked before they happen is what the tests of CarryGitCall and PublishArtifactHandler check.',
  },
  owns: [
    'src/contexts/work/application/services/run-traces.service.ts#RunTraces.leftAnything',
    'src/contexts/work/infrastructure/acl/question-runs.adapter.ts#QuestionRuns.isStuck',
    'src/contexts/work/application/services/run-traces.service.ts#RunTraces.markReply',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.waitsForAgent',
    'src/contexts/work/domain/aggregates/chat.aggregate.ts#Chat.wasTouchedBy',
  ],
  histories: HISTORIES,
  label: ({ place, acts, isSecondTry }) =>
    `The ${isSecondTry ? 'second ' : ''}run of ${place} ${acts.join(', ') || 'does nothing'}`,
  resolve: (history: History) => history,
  model: mustBeStuck,
  driver: noting(isStuck),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'stuck',
      'it is stuck while a question is open and it left nothing behind',
      seen(observations, 'stuck'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it counts as busy',
      law: 'it is stuck while a question is open and it left nothing behind',
      history: { enumerated: 0 },
      corrupt: saying('stuck', false),
    },
  ],
});
