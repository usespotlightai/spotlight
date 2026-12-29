// Which questions of a task have been read, since when and by whom, and when there was last something to tell people, whatever people and runs do.
//
//   the run asks; leon answers in the inbox                  // → read by leon as they answer
//   the run asks; Juno answers                               // → read, by nobody we know
//   the run asks; leon answers on an old server; the run asks; leon answers in the inbox // → both read by leon with the second answer
//   the run asks leon to approve; maya writes in another tool // → unread: a message decides nothing
//   the run asks; leon closes it                             // → unread
//   the run fails; leon answers; the run asks; leon opens it; the run fails // → the question is unread again, and there is news
//   the run asks; leon opens it; a hook fails                // → the question is unread again, and there is news
//   a hook fails; another hook fails; leon opens it; a hook fails // → still read, and nothing new
import { itemAt } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import {
  actingAs,
  connectionOf,
  LINE,
  LINEAR,
  loadable,
  openFrom,
  PEOPLE,
  RANK,
  START,
  stationAt,
  TEAM,
  TEAM_ID,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import {
  conversationsOf,
  lastNewsIn,
  notesIn,
} from '@work/domain/services/conversations';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, saying, seen } from './histories';

const JUNO = SpeakingAgent.of({ id: 'agent_juno', name: 'Juno' });

// Who gives the answer with each step that can be one. Null is nobody with an account.
const ANSWERS = {
  'leon answers in the inbox': 'leon',
  'leon writes to the run': 'leon',
  'leon approves': 'leon',
  'leon dismisses': 'leon',
  'leon connects': 'leon',
  'maya writes in another tool': 'maya',
  'somebody unknown writes in another tool': null,
  'a rule of the line answers': null,
  'Juno answers': null,
  'leon corrects Juno': 'leon',
} as const;

type Answer = keyof typeof ANSWERS;

const OTHERS = [
  'the run asks',
  'the run asks leon to approve',
  'the run asks leon to connect',
  'the run fails',
  'a hook fails',
  'another hook fails',
  'leon opens it',
  'maya opens it',
  'leon answers on a server of the last version',
  'leon closes it',
  'leon opens the conversation again',
] as const;

type Step = Answer | (typeof OTHERS)[number];

const isAnswer = (step: string): step is Answer => step in ANSWERS;

const STEPS: readonly Step[] = [
  ...OTHERS,
  ...Object.keys(ANSWERS).filter(isAnswer),
];

interface Question {
  readonly conversation: number;
  // The number of the step that read it, or null while it is unread.
  readonly readIn: number | null;
  readonly readBy: 'leon' | 'maya' | null;
}

type Waiting = 'words' | 'approval' | 'connection';

type Failing = 'run' | 'hook' | 'other hook';

interface Said {
  readonly questions: readonly Question[];
  // The number of the newest conversation, and whether it is open.
  readonly conversation: number;
  readonly isOpen: boolean;
  // What was asked last, and whether that still waits.
  readonly asksFor: Waiting | null;
  readonly waits: boolean;
  readonly isRunning: boolean;
  // What failed since the newest conversation last asked or was opened again, the last one last.
  readonly failed: readonly Failing[];
  // The number of the step that last had something to tell people.
  readonly toldIn: number | null;
  readonly junoAnswered: boolean;
}

const BEGUN: Said = {
  questions: [],
  conversation: 0,
  isOpen: false,
  asksFor: null,
  waits: false,
  isRunning: true,
  failed: [],
  toldIn: null,
  junoAnswered: false,
};

const readIn = (
  said: Said,
  step: number,
  by: 'leon' | 'maya' | null,
): readonly Question[] =>
  said.questions.map((each) =>
    each.conversation === said.conversation && each.readIn === null
      ? { ...each, readIn: step, readBy: by }
      : each,
  );

const askedFor = (said: Said, asksFor: Waiting, step: number): Said => {
  const conversation = said.isOpen ? said.conversation : said.conversation + 1;

  return {
    ...said,
    questions: [
      ...said.questions,
      { conversation, readIn: null, readBy: null },
    ],
    conversation,
    isOpen: true,
    asksFor,
    waits: true,
    isRunning: true,
    failed: [],
    toldIn: step,
  };
};

const failed = (said: Said, what: Failing, step: number): Said => {
  if (!said.waits) {
    return {
      ...askedFor(said, 'words', step),
      isRunning: false,
      failed: [what],
    };
  }

  const isNew = !said.failed.includes(what);
  // With another failure in between, people know of both.
  const comesInTurn =
    !isNew && itemAt(said.failed, said.failed.length - 1) !== what;

  const last = said.questions.length - 1;

  return {
    ...said,
    // The failure is told below the question that waits, so that question is unread again.
    questions: comesInTurn
      ? said.questions
      : said.questions.map((each, index) =>
          index === last ? { ...each, readIn: null, readBy: null } : each,
        ),
    isRunning: false,
    failed: [...said.failed, what],
    toldIn: isNew ? step : said.toldIn,
  };
};

// What an answer has to be for what is asked. Words are no decision, and no account.
const ANSWERED_WITH: Readonly<Record<Waiting, readonly Answer[]>> = {
  words: [
    'leon answers in the inbox',
    'leon writes to the run',
    'maya writes in another tool',
    'somebody unknown writes in another tool',
    'a rule of the line answers',
    'Juno answers',
    'leon corrects Juno',
  ],
  approval: ['leon approves', 'leon dismisses'],
  connection: ['leon connects'],
};

const KEPT_ASIDE: readonly Answer[] = [
  'maya writes in another tool',
  'somebody unknown writes in another tool',
  'a rule of the line answers',
  'leon corrects Juno',
];

const answeredWith = (
  said: Said,
  step: Answer,
  number: number,
): Said | null => {
  const { asksFor, waits, junoAnswered } = said;

  if (
    !waits ||
    asksFor === null ||
    (step === 'leon corrects Juno' && !junoAnswered)
  ) {
    return null;
  }

  if (!ANSWERED_WITH[asksFor].includes(step)) {
    return KEPT_ASIDE.includes(step) ? said : null;
  }

  return {
    ...said,
    questions: readIn(said, number, ANSWERS[step]),
    waits: false,
    junoAnswered: junoAnswered || step === 'Juno answers',
  };
};

// Null where the step cannot come then.
const after = (said: Said, step: Step, number: number): Said | null => {
  if (isAnswer(step)) {
    return answeredWith(said, step, number);
  }

  const { asksFor, waits } = said;

  switch (step) {
    case 'the run asks':
      return waits ? null : askedFor(said, 'words', number);
    case 'the run asks leon to approve':
      return waits ? null : askedFor(said, 'approval', number);
    case 'the run asks leon to connect':
      return waits ? null : askedFor(said, 'connection', number);
    case 'the run fails':
      return waits && !said.isRunning ? null : failed(said, 'run', number);
    case 'a hook fails':
      return failed(said, 'hook', number);
    case 'another hook fails':
      return failed(said, 'other hook', number);
    case 'leon opens it':
    case 'maya opens it':
      return said.conversation === 0
        ? null
        : {
            ...said,
            questions: readIn(
              said,
              number,
              step === 'leon opens it' ? 'leon' : 'maya',
            ),
          };
    case 'leon closes it':
      return waits
        ? { ...said, isOpen: false, waits: false, isRunning: false }
        : null;
    case 'leon opens the conversation again':
      return said.conversation > 0 && !said.isOpen
        ? { ...said, isOpen: true, waits: true, isRunning: false, failed: [] }
        : null;
    // It takes the answer and does not say that the question is read.
    case 'leon answers on a server of the last version':
      return waits && asksFor === 'words' ? { ...said, waits: false } : null;
  }
};

const allAfter = (steps: readonly Step[]): Said => {
  let said = BEGUN;

  for (const [index, step] of steps.entries()) {
    const next = after(said, step, index + 1);

    if (!next) {
      throw new Error(
        `${step} cannot come after ${steps.slice(0, index).join()}`,
      );
    }

    said = next;
  }

  return said;
};

const histories = (
  said: Said,
  number: number,
  most: number,
): (readonly Step[])[] =>
  most === 0
    ? [[]]
    : [
        [],
        ...STEPS.flatMap((step) => {
          const next = after(said, step, number);

          return next
            ? histories(next, number + 1, most - 1).map((rest) => [
                step,
                ...rest,
              ])
            : [];
        }),
      ];

const HISTORIES = histories(BEGUN, 1, 5);

const MINUTE = 60_000;
const timeOf = (step: number): Date => new Date(+START + step * MINUTE);

const begun = (): Task =>
  Task.add({
    line: LINE,
    at: stationAt('implementation').id,
    title: TaskTitle.of('Retry uploads'),
    rank: RANK,
    createdBy: PEOPLE.leon,
    startedByAgent: AgentStart.onItsOwn(JUNO),
    now: START,
    newId: () => 'task_1',
  }).assign(PEOPLE.leon, TEAM);

const changed = (before: Task, step: Step, number: number): Task => {
  const at = timeOf(number);
  const task = before.wantsRun(LINE)
    ? before.assignRun(RunId.of(`run_${number}`), LINE)
    : before;
  const run = task.currentRunId ?? RunId.of('run_none');
  const leon = actingAs(PEOPLE.leon);
  const said = (words: string, voice: Voice) => ({
    line: LINE,
    body: TaskNoteBody.of(words),
    at,
    voice,
  });
  const byLeon = said('The main one.', Voice.person(PEOPLE.leon));
  const heard = (voice: Voice): Task =>
    task.reactTo(
      {
        kind: 'answers',
        to: openFrom(task),
        aside: null,
        line: LINE,
        body: TaskNoteBody.of('The main one.'),
        anchor: null,
      },
      {
        at,
        voice,
        fromOutside: false,
        members: TEAM,
        attachments: [],
        ranksAtDestination: [],
      },
    ) ?? task;
  // Where the newest conversation began. One that is opened again is the same.
  const newest = (): NotePosition => {
    let from = 0;
    let isOpen = false;

    for (const { kind, position } of task.notes) {
      if (kind === 'asked' && !isOpen) {
        from = position.value;
      }

      if (kind === 'asked' || kind === 'reopened' || kind === 'passed') {
        isOpen = kind !== 'passed';
      }
    }

    return NotePosition.of(from);
  };

  switch (step) {
    case 'the run asks':
      return task.putToAPerson(run, said('Which queue?', Voice.station(run)));
    case 'the run asks leon to approve':
      return task.clearFor(
        ApprovalSubject.toolCall(
          ToolCall.of(
            Tool.of('linear.comment'),
            ToolInputs.of({ body: `comment ${number}` }),
          ),
        ),
        ApprovalNeeded.of('linear.comment', 'It posts publicly.', PEOPLE.leon),
        said('Approve linear.comment?', Voice.station(run)),
        run,
        null,
      ).task;
    case 'the run asks leon to connect':
      return task.askToConnect(
        run,
        said('Connect Linear.', Voice.station(run)),
        connectionOf(PEOPLE.leon),
      ).task;
    case 'the run fails':
      return task.failed(
        TaskFailure.fromRun('runner-lost'),
        said('The runner was lost.', Voice.station(run)),
        run,
        LINE,
      );
    case 'a hook fails':
    case 'another hook fails':
      return task.failed(
        TaskFailure.fromHook(
          step === 'a hook fails' ? 'notify' : 'audit',
          'loop',
        ),
        said('The hook ran in a loop.', Voice.station()),
        null,
        LINE,
      );
    case 'leon opens it':
      return task.read(newest(), at, PEOPLE.leon);
    case 'maya opens it':
      return task.read(newest(), at, PEOPLE.maya);
    case 'leon answers in the inbox':
      return task.answerAs(leon, openFrom(task), byLeon);
    case 'leon answers on a server of the last version': {
      const answered = task.answerAs(leon, openFrom(task), byLeon);

      return Task.rehydrate({
        ...answered,
        notes: answered.notes.map((note) =>
          note.kind === 'asked' && note.readAt?.getTime() === at.getTime()
            ? note.unreadAgain()
            : note,
        ),
      });
    }
    case 'leon writes to the run':
      return task.receiveMessage(
        task.currentRunId,
        byLeon,
        task.stationId,
        leon,
      );
    case 'leon approves':
      return task.answerAs(leon, openFrom(task), byLeon, 'approved');
    case 'leon dismisses':
      return task.answerAs(leon, openFrom(task), byLeon, 'dismissed');
    case 'leon connects': {
      const connected = task.connectionMade(TEAM_ID, LINEAR, PEOPLE.leon, {
        line: LINE,
        at,
      });

      if (!connected) {
        throw new Error('nothing waited for the account');
      }

      return connected;
    }
    case 'maya writes in another tool':
      return heard(Voice.world(PEOPLE.maya));
    case 'somebody unknown writes in another tool':
      return heard(Voice.world());
    case 'a rule of the line answers':
      return heard(Voice.station());
    case 'Juno answers':
      // Where the question is for a person, leon tags Juno on it first.
      return (
        task.answerDenied(JUNO.id, at) === null
          ? task
          : task.tagAgents([JUNO], byLeon, leon, TEAM)
      ).answeredByAgent(said('The main one.', Voice.agent(JUNO)));
    case 'leon corrects Juno':
      return task.corrected(byLeon, leon, TEAM);
    case 'leon closes it':
      return task.resolveAs(leon, openFrom(task), byLeon);
    case 'leon opens the conversation again':
      return task.reopenAs(leon, newest(), byLeon);
  }
};

const ALL_READ = 'each question is read since and by whom the steps say';
const TOLD =
  'there was last something to tell when it asked, or when something new failed';
const KEPT = 'what is stored of it can be loaded again';

interface Expected {
  readonly read: readonly string[];
  readonly told: string | null;
}

const newsOf = ({ notes }: Task): Date | null => {
  const conversations = conversationsOf(notes.map(({ kind }) => kind));
  const last = itemAt(conversations, conversations.length - 1);

  return last ? (lastNewsIn(notesIn(last, notes), false)?.at ?? null) : null;
};

oracleProperty({
  id: 'work-questions-read',
  law: {
    statement:
      'A question is unread until somebody opens its conversation or an answer to it is accepted, however the answer comes. Either reads all questions so far in the newest conversation, at that time and for everybody, and the one who opened or answered first is kept as who read it: nobody where an agent, a rule of the line or somebody without an account answers. Words mark nothing as read while an approval or an account is asked for, and neither does closing a conversation or opening it again. A failure before anybody answered makes the last question unread again, also where somebody opened the conversation again since. It is something new to tell people unless the same has failed since the question, or since the conversation was opened again. Failures that come in turn leave the question as it is once each of them was told; only one that repeats the failure right before it makes it unread. A server of the last version takes an answer and leaves the question unread; the next answer reads it too.',
    authority:
      "task.asks.spec.ts: 'what an answer reads'. task.aggregate.spec.ts: 'that comes again after something else' and 'below something that waits for an answer'. conversations.spec.ts: 'lastNewsIn'. The comment on Task.askedNotesRead.",
    limits:
      'One task that stays at one station and belongs to leon, with up to five steps. A task on hold, whose messages are kept aside, is in task.asks.spec.ts, and so is an answer to a question in an earlier conversation. Three things fail, the run and two hooks, each always in the same way. How often a failure is said to have come is in task.aggregate.spec.ts. Whom it notifies, and when, is in notifications-arrivals.oracle.test.mts. That the inbox shows what is stored here is in inbox-readings.e2e-spec.mts.',
  },
  owns: [
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.read',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.askedNotesRead',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.lastAskUnread',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.toldSinceTurned',
    'src/contexts/work/domain/services/conversations.ts#failuresSinceTurnedIn',
    'src/contexts/work/domain/services/conversations.ts#lastNewsIn',
    'src/contexts/work/domain/entities/task-note.entity.ts#TaskNote.read',
    'src/contexts/work/domain/entities/task-note.entity.ts#TaskNote.unreadAgain',
  ],
  histories: HISTORIES,
  label: (steps) => steps.join('; ') || 'nothing happens',
  model: (steps): Expected => {
    const { questions, toldIn } = allAfter(steps);

    return {
      read: questions.map(({ readIn: step, readBy }) =>
        step === null
          ? 'unread'
          : `read at ${timeOf(step).toISOString()} by ${readBy ?? 'nobody known'}`,
      ),
      told: toldIn === null ? null : timeOf(toldIn).toISOString(),
    };
  },
  driver: noting((steps, observe) => {
    let task = begun();

    for (const [index, step] of steps.entries()) {
      task = changed(task, step, index + 1);
    }

    observe(
      'read',
      task.notes
        .filter(({ kind }) => kind === 'asked')
        .map(({ readAt, readBy }) =>
          readAt
            ? `read at ${readAt.toISOString()} by ${readBy?.value.replace('user_', '') ?? 'nobody known'}`
            : 'unread',
        ),
    );
    observe('told', newsOf(task)?.toISOString() ?? null);
    observe('loads', loadable(task));
  }),
  check: (_steps, observations, expected: Expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('read', ALL_READ, seen(observations, 'read'), expected.read) ??
    differs('told', TOLD, seen(observations, 'told'), expected.told) ??
    differs('loads', KEPT, seen(observations, 'loads'), true) ??
    pass,
  calibrations: [
    {
      name: 'an answer reads only the newest question',
      law: ALL_READ,
      history: {
        enumerated: HISTORIES.findIndex(
          (steps) =>
            steps.join() ===
            'the run asks,leon answers on a server of the last version,the run asks,Juno answers',
        ),
      },
      corrupt: saying('read', [
        'unread',
        `read at ${timeOf(4).toISOString()} by nobody known`,
      ]),
    },
    {
      name: 'a message reads an approval that it cannot give',
      law: ALL_READ,
      history: {
        enumerated: HISTORIES.findIndex(
          (steps) =>
            steps.join() ===
            'the run asks leon to approve,maya writes in another tool',
        ),
      },
      corrupt: saying('read', [`read at ${timeOf(2).toISOString()} by maya`]),
    },
    {
      name: 'a failure that comes in turn is told again',
      law: TOLD,
      history: {
        enumerated: HISTORIES.findIndex(
          (steps) =>
            steps.join() === 'a hook fails,another hook fails,a hook fails',
        ),
      },
      corrupt: saying('told', timeOf(3).toISOString()),
    },
  ],
});
