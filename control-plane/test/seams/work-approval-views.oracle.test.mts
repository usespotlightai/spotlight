// What the default agent of a line does about a request that only a person can decide on.
//
//   the line names juno; the run asks for an approval                       // → people have it at once, and juno wakes up once
//   …; juno says what it thinks                                             // → people still decide, and juno sleeps again
//   …; maya decides, the run asks again, and juno speaks late                // → refused, so it never stands under the newer request
//   …; juno tries to answer it                                              // → refused
//   …; maya decides before juno woke up                                     // → juno does not wake up
//   the line names nobody; the run asks for an approval                     // → nobody wakes up
//   milo started the task; the run asks for an approval                     // → nobody wakes up, as before
import type { TeamAgent } from '@agents/application/ports/agents.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { DomainError } from '@shared-kernel/domain/exceptions/domain-error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import { TaskQuestions } from '@work/application/services/task-questions.service';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import {
  actingAs,
  askingApproval,
  connectionOf,
  LINE,
  loadable,
  PEOPLE,
  RANK,
  START,
  stationAt,
  TEAM,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskQuestionOverForAgent } from '@work/domain/events/task-question-over-for-agent.event';
import { TaskViewWanted } from '@work/domain/events/task-view-wanted.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import type { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, saying, seen } from './histories';

const JUNO = SpeakingAgent.of({ id: 'agent_juno', name: 'Juno' });
const MILO = SpeakingAgent.of({ id: 'agent_milo', name: 'Milo' });

const LOOKED_AFTER = [
  'nobody has the task',
  'juno has it for the line',
  'juno has it for the line, and text from outside led to it',
  'juno has it from maya',
  'milo started it',
] as const;

const ASKS = ['an approval', 'a connection'] as const;

const HELD = ['the line has it', 'maya holds it'] as const;

const NEXT = [
  'nothing more happens',
  'juno says what it thinks',
  'juno says it twice',
  'juno says something else on the task',
  'maya settles it, the run asks again, and juno speaks late',
  'juno tries to answer it',
  'maya settles it before the news arrives',
  'maya stops the run',
  'the news arrives twice',
  'juno cannot run now',
] as const;

const LATE = 'maya settles it, the run asks again, and juno speaks late';

const SPEAKS: ReadonlySet<(typeof NEXT)[number]> = new Set([
  'juno says what it thinks',
  'juno says it twice',
  'juno says something else on the task',
  LATE,
  'juno tries to answer it',
]);

interface History {
  readonly has: (typeof LOOKED_AFTER)[number];
  readonly asks: (typeof ASKS)[number];
  readonly held: (typeof HELD)[number];
  readonly next: (typeof NEXT)[number];
}

const isForTheLine = (has: History['has']): boolean =>
  has.startsWith('juno has it for the line');

const HISTORIES: readonly History[] = LOOKED_AFTER.flatMap((has) =>
  ASKS.flatMap((asks) =>
    HELD.flatMap((held) =>
      NEXT.map((next): History => ({ has, asks, held, next })),
    ),
  ),
).filter(
  // Another agent has no say on the task, and one on hold for a person asks nothing new by itself.
  ({ has, held, next }) =>
    (has.startsWith('juno') || !SPEAKS.has(next)) &&
    (held === 'the line has it' || next !== LATE),
);

interface Owed {
  // Whether people have it at once, whatever the agent does.
  readonly peopleHaveIt: boolean;
  // How often juno is asked to run. Each one can cost a run.
  readonly wakes: number;
  // Whether a wake-up that did not start yet is dropped.
  readonly sleeps: boolean;
  readonly refused: boolean;
  // Which requests people read a view under: the first, the second.
  readonly views: readonly number[];
  readonly waits: boolean;
}

const owedOf = ({ has, held, next }: History): Owed => {
  const wanted = isForTheLine(has) && held === 'the line has it';
  const settled = next === 'maya settles it before the news arrives';

  return {
    peopleHaveIt: true,
    wakes:
      wanted && !settled
        ? next === 'the news arrives twice' || next === LATE
          ? 2
          : 1
        : 0,
    sleeps:
      wanted &&
      (settled ||
        next === LATE ||
        next === 'juno says what it thinks' ||
        next === 'juno says it twice' ||
        next === 'maya stops the run'),
    refused:
      next === 'juno tries to answer it' ||
      (wanted && (next === LATE || next === 'juno says it twice')),
    views:
      wanted &&
      (next === 'juno says what it thinks' || next === 'juno says it twice')
        ? [1]
        : [],
    waits: !settled,
  };
};

const RUN = RunId.of('run_1');

const said = (words: string, voice: Voice) => ({
  line: LINE,
  body: TaskNoteBody.of(words),
  at: START,
  voice,
});

const taskOf = (has: History['has']): Task => {
  const task = Task.add({
    line: LINE,
    at: stationAt('implementation').id,
    title: TaskTitle.of('Fix the login'),
    rank: RANK,
    createdBy: PEOPLE.leon,
    startedByAgent:
      has === 'milo started it' ? AgentStart.onItsOwn(MILO) : null,
    ledFromOutside: has.endsWith('text from outside led to it'),
    now: START,
    newId: () => 'task_1',
  });

  if (isForTheLine(has)) {
    return task.followedForLine(JUNO);
  }

  return has === 'juno has it from maya' ? task.handedTo(JUNO, START) : task;
};

const heldBy = (task: Task, held: History['held']): Task =>
  held === 'maya holds it'
    ? task
        .holdFor(
          {
            id: HoldId.of('hold_1'),
            by: PEOPLE.maya,
            members: TEAM,
            line: LINE,
            currentRunStarted: false,
            at: START,
          },
          actingAs(PEOPLE.maya).team,
        )
        .receiveMessage(
          null,
          said('Look into it.', Voice.person(PEOPLE.maya)),
          null,
          actingAs(PEOPLE.maya),
        )
    : task;

// The thread that the first request opened, or the main chat of juno.
const chatFor = (request: NotePosition | null): Chat =>
  partial<Chat>({
    answerRefusal: () => null,
    questionOf: () => null,
    viewedIn: () => request,
  });

const RULE = 'people have it at once, and the default agent only adds its view';
const STORED = 'what is stored of it can be loaded again';

oracleProperty({
  id: 'work-approval-views',
  law: {
    statement:
      'When a task asks for an approval or a connection, people have it at once. If the default agent of the line looks after the task, it wakes up once to say what it thinks, and nobody waits for that. It cannot answer the request. Its words leave the request open. When a person settled the request, stopped the run, or the agent said what it thinks, a wake-up that did not start yet is dropped. What it says too late is refused, so it never stands under a newer request. A second view is refused, and what else it says on the task is no view. An agent whose own the task is, or a task on hold, wakes nobody.',
    authority:
      "The owner's decision that approvals and missing connections are at people at once, that the agent adds its view underneath, cannot approve, and that nobody has to wait for it; and that a line without a default agent costs what it costs today.",
    limits:
      'At most two requests of one task. That the same news starts no second run is up to the key of the wake-up, in agent-wake-ups. What the view looks like is in AgentView.stories.tsx.',
  },
  owns: [
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.wantsViewOf',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.viewedByAgent',
    'src/contexts/work/application/services/task-questions.service.ts#TaskQuestions.onViewWanted',
  ],
  histories: HISTORIES,
  label: ({ has, asks, held, next }) =>
    `${has}; ${held}; the run asks for ${asks}; ${next}`,
  model: owedOf,
  driver: noting(async ({ has, asks, held, next }, observe) => {
    const working = heldBy(taskOf(has), held).assignRun(RUN, LINE);

    working.pullEvents();

    const asksOn = (task: Task, run: RunId): Task =>
      asks === 'an approval'
        ? askingApproval(task, run, null, START)
        : task.askToConnect(
            run,
            said('Connect Linear.', Voice.station(run)),
            connectionOf(PEOPLE.maya),
          ).task;
    const asking = asksOn(working, RUN);
    const first = asking.pendingAsk?.position ?? null;
    let stored = asking;
    let wakes = 0;
    let sleeps = false;
    let refused = false;
    const keys = new Set<string>();
    const questions = new TaskQuestions(
      partial<TaskRepository>({
        find: async () => stored,
        save: async (task) => {
          stored = task;
        },
      }),
      partial<ChatRepository>({ find: async () => null }),
      partial<LineMapsPort>({ findByStation: async () => LINE }),
      agentsOf([
        partial<TeamAgent>({
          id: AgentId.of(JUNO.id.value),
          name: 'Juno',
          teamId: TEAM_ID,
        }),
      ]),
      partial<WakeUpsPort>({
        request: async ({ cause }) => {
          wakes += 1;
          keys.add(cause.key);

          return next === 'juno cannot run now'
            ? { refused: 'at-ceiling' }
            : 'waiting';
        },
        questionClosed: async () => {
          sleeps = true;
        },
        closingOf: async () => 'open',
      }),
      partial<TaskDispatching>({ runIdFor: async () => RunId.of('run_2') }),
      { inTransaction: (work) => work() },
      { now: () => START, sleep: async () => {} },
      partial<PersonReaderPort>({ find: async () => null }),
      { markReply: async () => undefined },
      { mayFollow: async () => false },
    );
    const peopleHaveIt = asking.firstResponder === null;
    const news = asking.pullEvents();
    const heard = async (events: typeof news) => {
      for (const event of events) {
        if (event instanceof TaskViewWanted) {
          await questions.onViewWanted(event);
        }
        if (event instanceof TaskQuestionOverForAgent) {
          await questions.onOver(event);
        }
      }
    };
    const changes = async (change: () => Task) => {
      stored = change();
      await heard(stored.pullEvents());
    };

    if (next === 'maya settles it before the news arrives') {
      const settled = stored.closeConversation(
        said('Not needed.', Voice.person(PEOPLE.maya)),
      );

      stored = settled;
      await heard([...news, ...settled.pullEvents()]);
    } else {
      await heard(news);
    }

    if (next === 'the news arrives twice') {
      await heard(news);
    }

    if (next === 'maya stops the run') {
      await changes(() => stored.runStoppedByAPerson(START));
    }

    const viewed = wakes > 0 ? first : null;

    if (next === LATE) {
      await changes(() =>
        stored.closeConversation(
          said('Not needed.', Voice.person(PEOPLE.maya)),
        ),
      );

      const again = RunId.of('run_again');

      await changes(() =>
        asksOn(
          stored.running ? stored : stored.assignRun(again, LINE),
          stored.currentRunId ?? again,
        ),
      );
    }

    if (SPEAKS.has(next)) {
      try {
        for (const _ of next === 'juno says it twice' ? [1, 2] : [1]) {
          await questions.answer(
            JUNO.id,
            stored.id,
            'I would approve it.',
            next === 'juno tries to answer it' ? 'answer' : 'pass-on',
            RunId.of('run_juno'),
            chatFor(
              next === 'juno says something else on the task' ? null : viewed,
            ),
          );
          await heard(stored.pullEvents());
        }
      } catch (error) {
        if (!(error instanceof DomainError)) {
          throw error;
        }
        refused = true;
      }
    }

    observe('owed', {
      peopleHaveIt: peopleHaveIt && stored.firstResponder === null,
      wakes,
      sleeps,
      refused,
      views: stored.notes.flatMap(({ viewOn }) =>
        viewOn ? [first && viewOn.equals(first) ? 1 : 2] : [],
      ),
      waits: stored.awaitingReview,
    });
    observe('keys', keys.size <= (next === LATE ? 2 : 1));
    observe('loads', loadable(stored));
  }),
  check: (_history, observations, owed): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('owed', RULE, seen(observations, 'owed'), owed) ??
    differs(
      'keys',
      'one request wakes it once',
      seen(observations, 'keys'),
      true,
    ) ??
    differs('loads', STORED, seen(observations, 'loads'), true) ??
    pass,
  calibrations: [
    {
      name: 'people wait for the agent',
      law: RULE,
      history: { enumerated: 0 },
      corrupt: saying('owed', {
        peopleHaveIt: false,
        wakes: 1,
        sleeps: false,
        refused: false,
        views: [],
        waits: true,
      }),
    },
    {
      name: 'two keys for one request',
      law: 'one request wakes it once',
      history: { enumerated: 0 },
      corrupt: saying('keys', false),
    },
    {
      name: 'it cannot be loaded',
      law: STORED,
      history: { enumerated: 0 },
      corrupt: saying('loads', false),
    },
  ],
});
