// Tasks as they come to stand by what runs and people do to them, for the tests of the inbox. The aggregates make every change, so only what can
// happen is here; the facts say what became of a task without a word on what the inbox makes of it.
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import {
  actingAs,
  askingApproval,
  connectionOf,
  LINE,
  openFrom,
  PEOPLE,
  RANK,
  stationAt,
  TEAM,
} from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { InboxRequest } from '@work/domain/aggregates/inbox-request.aggregate';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { AssignedToAnotherPersonError } from '@work/domain/exceptions/assigned-to-another-person.error';
import { InvalidApprovalAnswerError } from '@work/domain/exceptions/invalid-approval-answer.error';
import { InvalidTaskTransitionError } from '@work/domain/exceptions/invalid-task-transition.error';
import { NotOnTheTeamAskedError } from '@work/domain/exceptions/not-on-the-team-asked.error';
import { RunAwaitsDecisionError } from '@work/domain/exceptions/run-awaits-decision.error';
import { AwaitedTurn } from '@work/domain/value-objects/awaited-turn.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { InboxRequestAsks } from '@work/domain/value-objects/inbox-request-asks.vo';
import type { InboxRequestForm } from '@work/domain/value-objects/inbox-request-form';
import { InboxRequestId } from '@work/domain/value-objects/inbox-request-id.vo';
import { InboxRequestSubject } from '@work/domain/value-objects/inbox-request-subject.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { ResolvedHandover } from '@work/domain/value-objects/resolved-handover.vo';
import { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { inboxRequest } from '@work/infrastructure/persistence/drizzle/schemas/inbox-request.schema';
import {
  task as taskTable,
  taskNote,
} from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { workStation } from '@work/infrastructure/persistence/drizzle/schemas/work-station.schema';
import { eq, inArray, sql } from 'drizzle-orm';

const STEPS = [
  'the run asks',
  'the run fails',
  'the run asks maya to approve',
  'the run asks maya to connect',
  'leon answers',
  'maya answers',
  'leon resolves it',
  'leon opens it again',
  'leon reads it',
  'maya gets it',
  'nobody has it',
  'ola writes',
  'the run moves it on',
  'it is completed',
  'memories are proposed',
  'tasks are proposed',
  'an alert is raised',
  'leon reads the requests',
  'leon closes the requests',
  'the requests are settled',
  'the requests ask again',
  'it is deleted',
] as const;

export type InboxStep = (typeof STEPS)[number];

export interface InboxState {
  readonly task: Task;
  readonly requests: readonly InboxRequest[];
  readonly isDeleted: boolean;
}

const MINUTE = 60_000;

const REFUSALS = [
  AssignedToAnotherPersonError,
  InvalidApprovalAnswerError,
  InvalidTaskTransitionError,
  NotOnTheTeamAskedError,
  RunAwaitsDecisionError,
];

const said = (now: Date, body: string, voice: Voice) => ({
  line: LINE,
  body: TaskNoteBody.of(body),
  at: now,
  voice,
});

const runNamed = (task: Task, now: Date): RunId =>
  RunId.of(`run_${task.id.value}_${now.getTime()}`);

const handedOn = (task: Task, now: Date): Task =>
  task.wantsRun(LINE) ? task.assignRun(runNamed(task, now), LINE) : task;

const lastFrom = (task: Task): NotePosition | null => {
  let from: NotePosition | null = null;

  task.notes.forEach((note, index) => {
    const before = task.notes.slice(0, index).map(({ kind }) => kind);
    const turns = before.filter(
      (kind) => kind === 'asked' || kind === 'passed' || kind === 'reopened',
    );

    if (
      note.kind === 'asked' &&
      (from === null || turns[turns.length - 1] === 'passed')
    ) {
      from = NotePosition.of(index);
    }
  });

  return from;
};

type Change = (task: Task, now: Date) => Task;

const byTheRun =
  (change: (task: Task, run: RunId, now: Date) => Task): Change =>
  (task, now) =>
    task.currentRunId ? change(task, task.currentRunId, now) : task;

const movedOn = (task: Task, run: RunId, now: Date): Task => {
  const to = stationAt(
    task.stationId.equals(stationAt('implementation').id)
      ? 'code-review'
      : 'implementation',
  ).id;

  return handedOn(
    task
      .deferMove(LINE, to, said(now, 'Ready.', Voice.station(run)))
      .moveAsDeferred(run, LINE, to, RANK, {
        newNote: said(now, 'Moves on.', Voice.station(run)),
        handover: ResolvedHandover.done(TaskNoteBody.of('Done.')),
      }),
    now,
  );
};

const BY_THE_RUN: Readonly<Partial<Record<InboxStep, Change>>> = {
  'the run asks': byTheRun((task, run, now) =>
    task.awaitTurn({
      turn: AwaitedTurn.of(run, task.notes.length + 1),
      note: said(now, 'Which queue should I drain?', Voice.station(run)),
      session: HarnessSession.of(`session_${run.value}`),
      runner: RunnerId.of('runner_1'),
      runAsked: true,
    }),
  ),
  'the run fails': byTheRun((task, run, now) =>
    task.failed(
      TaskFailure.fromRun('runner-lost'),
      said(now, 'The runner was lost.', Voice.station(run)),
      run,
      LINE,
    ),
  ),
  'the run asks maya to approve': byTheRun((task, run, now) =>
    askingApproval(task, run, PEOPLE.maya, now),
  ),
  'the run moves it on': byTheRun(movedOn),
  'the run asks maya to connect': byTheRun(
    (task, run, now) =>
      task.askToConnect(
        run,
        said(now, 'Connect Linear.', Voice.station(run)),
        connectionOf(PEOPLE.maya),
      ).task,
  ),
};

const answeredBy =
  (person: UserId): Change =>
  (task, now) =>
    task.openConversation
      ? handedOn(
          task.answerAs(
            actingAs(person),
            openFrom(task),
            said(now, 'Drain the upload queue.', Voice.person(person)),
            task.openAsk?.approval?.open ? 'approved' : null,
          ),
          now,
        )
      : task;

// Kim takes part only as a second author of what ola writes.
export const KIM = UserId.of('user_kim');

const written = (task: Task, now: Date): Task => {
  const voice = Voice.person(PEOPLE.ola, [KIM]);

  return task.holdsOnMessage(task.currentRunId, voice, task.stationId, LINE)
    ? task
    : handedOn(
        task.receiveMessage(
          task.currentRunId,
          said(now, 'Use a bounded queue.', voice),
          task.stationId,
          actingAs(PEOPLE.ola),
        ),
        now,
      );
};

const completed: Change = (task, now) =>
  task.placeAt(
    LINE,
    stationAt('completed').id,
    RANK,
    said(now, 'Moved to Completed.', Voice.station()),
    { mover: PEOPLE.leon },
  ).task;

const BY_PEOPLE: Readonly<Partial<Record<InboxStep, Change>>> = {
  'leon answers': answeredBy(PEOPLE.leon),
  'maya answers': answeredBy(PEOPLE.maya),
  'leon resolves it': (task, now) =>
    task.openConversation
      ? task.resolveAs(
          actingAs(PEOPLE.leon),
          openFrom(task),
          said(now, 'Resolved.', Voice.person(PEOPLE.leon)),
        )
      : task,
  'leon opens it again': (task, now) => {
    const from = lastFrom(task);

    return from && !task.openConversation
      ? task.reopenAs(
          actingAs(PEOPLE.leon),
          from,
          said(now, 'Opened again.', Voice.person(PEOPLE.leon)),
        )
      : task;
  },
  'leon reads it': (task, now) => {
    const from = lastFrom(task);

    return from ? task.read(from, now, PEOPLE.leon) : task;
  },
  'maya gets it': (task) => task.assign(PEOPLE.maya, TEAM),
  'nobody has it': (task) => task.unassign(),
  'ola writes': written,
  'it is completed': completed,
};

const taskAfter = (task: Task, step: InboxStep, now: Date): Task =>
  (BY_THE_RUN[step] ?? BY_PEOPLE[step])?.(task, now) ?? task;

const PROPOSED: Readonly<Partial<Record<InboxStep, InboxRequestForm>>> = {
  'memories are proposed': 'memories',
  'tasks are proposed': 'task-proposals',
  'an alert is raised': 'alert',
};

const TO_REQUESTS: Readonly<
  Partial<Record<InboxStep, (request: InboxRequest, now: Date) => InboxRequest>>
> = {
  'leon reads the requests': (request, now) => request.readBy(PEOPLE.leon, now),
  'leon closes the requests': (request, now) => request.resolve(now, true),
  'the requests are settled': (request, now) => request.settled(now),
  'the requests ask again': (request, now) =>
    request.asksAgain(request.asks, now, now),
};

const requestsAfter = (
  { task, requests }: InboxState,
  step: InboxStep,
  now: Date,
): readonly InboxRequest[] => {
  const form = PROPOSED[step];

  if (form) {
    return requests.some((each) => each.form === form)
      ? requests
      : [
          ...requests,
          InboxRequest.create({
            id: InboxRequestId.of(`${form}_${task.id.value}`),
            workspaceId: task.workspaceId,
            taskId: task.id,
            form,
            about: InboxRequestSubject.of(`about_${form}`),
            asks: InboxRequestAsks.of(form === 'task-proposals' ? 2 : 1),
            now,
          }),
        ];
  }

  const change = TO_REQUESTS[step];

  return change ? requests.map((each) => change(each, now)) : requests;
};

const begun = (id: string, at: Date): InboxState => {
  const task = Task.add({
    line: LINE,
    at: stationAt('implementation').id,
    title: TaskTitle.of(`Retry uploads ${id}`),
    rank: RANK,
    createdBy: PEOPLE.leon,
    now: at,
    newId: () => id,
  });

  return {
    task: task.assignRun(runNamed(task, at), LINE).assign(PEOPLE.leon, TEAM),
    requests: [],
    isDeleted: false,
  };
};

// Null where somebody refuses the step, or it changes nothing.
const after = (
  state: InboxState,
  step: InboxStep,
  now: Date,
): InboxState | null => {
  if (step === 'it is deleted') {
    return { ...state, isDeleted: true };
  }

  try {
    const task = taskAfter(state.task, step, now);
    const requests = requestsAfter(state, step, now);

    return task === state.task &&
      requests.length === state.requests.length &&
      requests.every((each, index) => each === state.requests[index])
      ? null
      : { ...state, task, requests };
  } catch (error) {
    if (REFUSALS.some((type) => error instanceof type)) {
      return null;
    }
    throw error;
  }
};

// The task with that id once the steps came, a minute apart. Null where one of them cannot come there.
export const inboxStateAfter = (
  id: string,
  steps: readonly InboxStep[],
  at: number,
): InboxState | null => {
  let state: InboxState | null = begun(id, new Date(at));

  for (const [index, step] of steps.entries()) {
    state =
      state && !state.isDeleted
        ? after(state, step, new Date(at + (index + 1) * MINUTE))
        : null;
  }

  return state;
};

// Every sequence of up to that many steps of which each one changes something, from that first one where it is named.
export const inboxHistories = (
  most: number,
  first?: InboxStep,
): readonly (readonly InboxStep[])[] => {
  const all: (readonly InboxStep[])[] = [[]];
  let longest: readonly (readonly InboxStep[])[] = [[]];

  for (let length = 1; length <= most; length += 1) {
    longest = longest.flatMap((steps) =>
      STEPS.filter(
        (step) => length > 1 || first === undefined || step === first,
      )
        .map((step) => [...steps, step])
        .filter((each) => inboxStateAfter('task', each, 0) !== null),
    );
    all.push(...longest);
  }

  return all;
};

// Moves stored tasks to the same line of another team or workspace. The aggregates know one line only.
export const storePlaces = async (
  db: DrizzleDatabase,
  tasks: readonly {
    readonly id: string;
    readonly workspace: string;
    readonly team: string;
  }[],
): Promise<void> => {
  const places = new Map(
    tasks.map((each) => [`${each.workspace}_${each.team}`, each]),
  );

  for (const [place, { workspace, team }] of places) {
    const ids = tasks
      .filter((each) => each.workspace === workspace && each.team === team)
      .map(({ id }) => id);
    const there = (stationId: string) => `${place}_${stationId}`;

    await db.insert(workStation).values(
      LINE.stations.map((each) => ({
        stationId: there(each.id.value),
        workspaceId: workspace,
        teamId: team,
        lineId: `${place}_line`,
        lineKey: 'delivery',
        lineName: 'Delivery',
        key: each.key.value,
        name: each.name.value,
        kind: each.kind,
        color: '#7a7a7a',
        position: each.position,
      })),
    );
    await db
      .update(taskTable)
      .set({
        workspaceId: workspace,
        stationId: sql`${there('')} || ${taskTable.stationId}`,
      })
      .where(inArray(taskTable.id, ids));
    await db
      .update(taskNote)
      .set({ stationId: sql`${there('')} || ${taskNote.stationId}` })
      .where(inArray(taskNote.taskId, ids));
    await db
      .update(inboxRequest)
      .set({ workspaceId: workspace })
      .where(inArray(inboxRequest.taskId, ids));
  }
};

// As another server closes or opens a request while somebody reads the list.
export const storeResolvedAt = async (
  db: DrizzleDatabase,
  requestId: string,
  resolvedAt: Date | null,
): Promise<void> => {
  await db
    .update(inboxRequest)
    .set({ resolvedAt })
    .where(eq(inboxRequest.id, requestId));
};

const ASKING: readonly InboxStep[] = [
  'the run asks',
  'the run asks maya to approve',
  'the run asks maya to connect',
];

export interface Told {
  readonly at: number;
  readonly what: 'question' | 'failure';
}

// What the run told people, and when, by the steps alone and without a word of the notes.
export const toldBy = (
  steps: readonly InboxStep[],
  at: number,
): readonly Told[] =>
  steps.flatMap((step, index): readonly Told[] => {
    const when = at + (index + 1) * MINUTE;

    return step === 'the run fails'
      ? [{ at: when, what: 'failure' }]
      : ASKING.includes(step)
        ? [{ at: when, what: 'question' }]
        : [];
  });

export interface NoteFacts {
  readonly kind: string;
  readonly at: number;
  readonly isRead: boolean;
  // Who opened or answered it first.
  readonly readBy: string | null;
  readonly by: readonly string[];
  readonly isResolving: boolean;
  // Whom it asks by name, while it waits for them.
  readonly asksOf: string | null;
}

export interface TaskFacts {
  readonly id: string;
  readonly createdAt: number;
  readonly isDeleted: boolean;
  readonly isFinished: boolean;
  readonly run: string | null;
  readonly assignee: string | null;
  readonly notes: readonly NoteFacts[];
  readonly requests: readonly {
    readonly id: string;
    readonly form: InboxRequestForm;
    readonly asks: number;
    readonly openedAt: number;
    readonly closedAt: number | null;
    readonly isClosedByAPerson: boolean;
    readonly readBy: readonly string[];
  }[];
}

export const factsOf = ({
  task,
  requests,
  isDeleted,
}: InboxState): TaskFacts => ({
  id: task.id.value,
  createdAt: task.createdAt.getTime(),
  isDeleted,
  isFinished: task.finishedAt !== null,
  run: task.currentRunId?.value ?? null,
  assignee: task.assignee?.value ?? null,
  notes: task.notes.map((note) => {
    const { approval, connectionAsk } = note;

    return {
      kind: note.kind,
      at: note.at.getTime(),
      isRead: note.readAt !== null,
      readBy: note.readBy?.value ?? null,
      by: [note.voice.author, ...note.voice.coAuthors].flatMap((each) =>
        each instanceof UserId ? [each.value] : [],
      ),
      isResolving: note.form === 'resolved',
      asksOf: approval?.open
        ? (approval.askedOf?.value ?? null)
        : connectionAsk && !connectionAsk.met
          ? connectionAsk.personId.value
          : null,
    };
  }),
  requests: requests.map((each) => ({
    id: each.id.value,
    form: each.form,
    asks: each.asks.value,
    openedAt: each.openedAt.getTime(),
    closedAt: each.resolvedAt?.getTime() ?? null,
    isClosedByAPerson: each.resolvedByAPerson,
    readBy: each.reads.map(({ by }) => by.value),
  })),
});
