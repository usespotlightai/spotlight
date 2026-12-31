import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import { PLAIN_STATION_COLOR } from '@lines/application/contracts/line-view.contract';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { AttachmentSummary } from '@work/application/ports/attachment-reader.port';
import type {
  InboxConnection,
  InboxFailure,
  InboxFoldedVisit,
  InboxNote,
} from '@work/application/ports/inbox-reader.port';
import type {
  RunReview,
  TaskMoveSummary,
} from '@work/application/ports/run-reader.port';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskNoteKind } from '@work/domain/entities/task-note.entity';
import type { OpenAsk } from '@work/domain/services/conversation-audience';
import {
  conversationsOf,
  notesIn,
  openAskIn,
  pendingIn,
  reviewsIn,
  TURNING_NOTE_KINDS,
} from '@work/domain/services/conversations';
import { deferralWaitingIn } from '@work/domain/services/deferred-moves';
import { foldedVisits } from '@work/domain/services/folded-visits';
import type { HeldFor } from '@work/domain/services/hold-rights';
import { Approval } from '@work/domain/value-objects/approval.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ConversationId } from '@work/domain/value-objects/conversation-id.vo';
import { NoteMove } from '@work/domain/value-objects/note-move.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';
import { firstOpenerOf } from '@work/infrastructure/persistence/drizzle/first-opener';
import { toDeferredMove } from '@work/infrastructure/persistence/drizzle/mappers/deferred-move.mapper';
import {
  OWNED_PULL_REQUEST_COLUMNS,
  toOwnedPullRequest,
} from '@work/infrastructure/persistence/drizzle/mappers/owned-pull-request.mapper';
import { approvalOf } from '@work/infrastructure/persistence/drizzle/readers/approval-view';
import {
  questionOf,
  questionThreadsFor,
} from '@work/infrastructure/persistence/drizzle/readers/question-threads';
import { dispatch } from '@work/infrastructure/persistence/drizzle/schemas/dispatch.schema';
import {
  type ApprovalRow,
  type ConnectionAskRow,
  type FailureRow,
  type NoteMoveRow,
  task,
  taskAttachment,
  taskHold,
  taskNote,
  taskPullRequest,
} from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import { workStation } from '@work/infrastructure/persistence/drizzle/schemas/work-station.schema';
import {
  and,
  asc,
  between,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

const deferredStation = alias(workStation, 'deferred_station');
const movedTo = alias(workStation, 'moved_to');

export interface TaskAttachments {
  readonly own: readonly AttachmentSummary[];
  readonly byNote: ReadonlyMap<number, readonly AttachmentSummary[]>;
}

const NONE: TaskAttachments = { own: [], byNote: new Map() };

interface Gathered {
  own: AttachmentSummary[];
  byNote: Map<number, AttachmentSummary[]>;
}

export const attachmentsOf = (
  byTask: ReadonlyMap<string, TaskAttachments>,
  taskId: string,
): TaskAttachments => byTask.get(taskId) ?? NONE;

export const attachmentsFor = async (
  db: DrizzleDatabase,
  taskIds: readonly string[],
): Promise<Map<string, TaskAttachments>> => {
  const byTask = new Map<string, Gathered>();
  const named = [...new Set(taskIds)];

  if (named.length === 0) {
    return byTask;
  }

  const rows = await db
    .select({
      taskId: taskAttachment.taskId,
      notePosition: taskAttachment.notePosition,
      id: taskAttachment.id,
      name: taskAttachment.name,
      contentType: taskAttachment.contentType,
      size: taskAttachment.size,
    })
    .from(taskAttachment)
    .where(inArray(taskAttachment.taskId, named))
    .orderBy(asc(taskAttachment.notePosition), asc(taskAttachment.place));

  for (const { taskId, notePosition, ...file } of rows) {
    const files: Gathered = byTask.get(taskId) ?? {
      own: [],
      byNote: new Map(),
    };

    if (notePosition === null) {
      files.own.push(file);
    } else {
      files.byNote.set(notePosition, [
        ...(files.byNote.get(notePosition) ?? []),
        file,
      ]);
    }

    byTask.set(taskId, files);
  }

  return byTask;
};

const failed = (parts: FailureRow | null): InboxFailure | null =>
  parts
    ? {
        source: parts.source,
        code: parts.code,
        occurrences: parts.occurrences,
      }
    : null;

const connecting = (
  parts: ConnectionAskRow | null,
  named: ReadonlyMap<string, { readonly name: string }>,
): InboxConnection | null =>
  parts
    ? {
        integration: parts.integration,
        integrationName: parts.integrationName,
        personId: parts.personId,
        personName: named.get(parts.personId)?.name ?? '',
        met: parts.met,
        newHost: parts.newHost ?? null,
      }
    : null;

const NOTE_COLUMNS = {
  taskId: taskNote.taskId,
  position: taskNote.position,
  station: taskNote.station,
  stationId: taskNote.stationId,
  stationColor: workStation.color,
  stationPosition: workStation.position,
  runId: taskNote.runId,
  kind: taskNote.kind,
  form: taskNote.form,
  voice: taskNote.voice,
  readAt: taskNote.readAt,
  body: taskNote.body,
  at: taskNote.at,
  authorId: taskNote.authorId,
  agentId: taskNote.agentId,
  agentName: taskNote.agentName,
  tagged: taskNote.tagged,
  askedFirst: taskNote.askedFirst,
  source: taskNote.source,
  deferredTo: deferredStation.name,
  coAuthorIds: taskNote.coAuthorIds,
  approval: taskNote.approval,
  failure: taskNote.failure,
  connectionAsk: taskNote.connectionAsk,
  resumption: taskNote.resumption,
  move: taskNote.move,
  movedTo: movedTo.name,
  suggestsClosing: taskNote.suggestsClosing,
  viewOn: taskNote.viewOn,
};

type NoteRow = Pick<
  typeof taskNote.$inferSelect,
  | 'taskId'
  | 'position'
  | 'station'
  | 'stationId'
  | 'runId'
  | 'kind'
  | 'form'
  | 'voice'
  | 'readAt'
  | 'body'
  | 'at'
  | 'authorId'
  | 'agentId'
  | 'agentName'
  | 'tagged'
  | 'askedFirst'
  | 'source'
  | 'coAuthorIds'
  | 'approval'
  | 'failure'
  | 'connectionAsk'
  | 'resumption'
  | 'move'
  | 'suggestsClosing'
  | 'viewOn'
> & {
  readonly stationColor: string | null;
  readonly stationPosition: number | null;
  readonly deferredTo: string | null;
  readonly movedTo: string | null;
};

// The tasks with a pull request that is not merged or closed.
export const tasksWithUnsettledPullRequests = async (
  db: DrizzleDatabase,
  taskIds: readonly string[],
): Promise<ReadonlySet<string>> => {
  if (taskIds.length === 0) {
    return new Set();
  }

  const rows = await db
    .select(OWNED_PULL_REQUEST_COLUMNS)
    .from(taskPullRequest)
    .where(inArray(taskPullRequest.taskId, [...taskIds]));

  return new Set(
    rows
      .filter((row) => !toOwnedPullRequest(row).settled)
      .map((row) => row.taskId),
  );
};

const waitingDeferralsFor = async (
  db: DrizzleDatabase,
  taskIds: readonly string[],
): Promise<Map<string, number>> => {
  const [stored, withUnsettledPullRequest] = await Promise.all([
    db
      .select({
        taskId: taskNote.taskId,
        position: taskNote.position,
        kind: taskNote.kind,
        approval: taskNote.approval,
        deferredMove: taskNote.deferredMove,
        currentRunId: task.currentRunId,
      })
      .from(taskNote)
      .innerJoin(task, eq(task.id, taskNote.taskId))
      .where(inArray(taskNote.taskId, [...taskIds]))
      .orderBy(asc(taskNote.taskId), asc(taskNote.position)),
    tasksWithUnsettledPullRequests(db, taskIds),
  ]);
  const rows = stored.map((row) => ({
    ...row,
    deferredMove: row.deferredMove && toDeferredMove(row.deferredMove),
  }));
  const trails = new Map<string, (typeof rows)[number][]>();

  for (const row of rows) {
    trails.set(row.taskId, [...(trails.get(row.taskId) ?? []), row]);
  }

  return new Map(
    [...trails].flatMap(([taskId, notes]) => {
      const waiting = deferralWaitingIn(
        notes,
        (notes[0]?.currentRunId ?? null) !== null,
        withUnsettledPullRequest.has(taskId),
      );

      return waiting ? [[taskId, waiting.position] as const] : [];
    }),
  );
};

const nameOrSomeone = (name: string | undefined): string => {
  const trimmed = name?.trim();

  return nonEmpty(trimmed) ? trimmed : 'Someone';
};

export const movedIn = (
  row: NoteMoveRow | null,
  station: string | null,
  named: ReadonlyMap<
    string,
    { readonly name: string; readonly image: string | null }
  >,
): InboxNote['move'] => {
  if (!row) {
    return null;
  }

  const move = NoteMove.rehydrate(row);
  const who = move.who?.value;

  return {
    station,
    by: move.by,
    person: nonEmpty(who)
      ? {
          id: who,
          name: nameOrSomeone(named.get(who)?.name),
          image: named.get(who)?.image ?? null,
        }
      : null,
    why: move.why,
  };
};

const inboxNotesOf = async (
  db: DrizzleDatabase,
  people: PersonReaderPort,
  rows: readonly NoteRow[],
): Promise<(InboxNote & { readonly taskId: string })[]> => {
  if (rows.length === 0) {
    return [];
  }

  const taskIds = [...new Set(rows.map((row) => row.taskId))];
  const [attached, authors, waiting, threads] = await Promise.all([
    attachmentsFor(
      db,
      rows.map((row) => row.taskId),
    ),
    people.findMany(
      rows.flatMap((row) => [
        ...(nonEmpty(row.authorId) ? [UserId.of(row.authorId)] : []),
        ...row.coAuthorIds.map(UserId.of),
        ...(row.connectionAsk ? [UserId.of(row.connectionAsk.personId)] : []),
        ...(nonEmpty(row.approval?.askedOf)
          ? [UserId.of(row.approval.askedOf)]
          : []),
        ...(nonEmpty(row.move?.who) ? [UserId.of(row.move.who)] : []),
      ]),
    ),
    waitingDeferralsFor(db, taskIds),
    questionThreadsFor(db, rows),
  ]);

  return rows.map((row) => {
    const author = nonEmpty(row.authorId)
      ? authors.get(row.authorId)
      : undefined;

    return {
      taskId: row.taskId,
      position: row.position,
      station: row.station,
      stationId: row.stationId,
      stationColor: row.stationColor ?? PLAIN_STATION_COLOR,
      stationPosition: row.stationPosition,
      runId: row.runId,
      kind: row.kind,
      form: row.form,
      voice: row.voice,
      body: row.body,
      attachments:
        attachmentsOf(attached, row.taskId).byNote.get(row.position) ?? [],
      at: row.at,
      readAt: row.readAt,
      author: nonEmpty(row.authorId)
        ? {
            id: row.authorId,
            name: author?.name ?? '',
            image: author?.image ?? null,
          }
        : null,
      coAuthors: row.coAuthorIds.map((id) => ({
        id,
        name: authors.get(id)?.name ?? '',
        image: authors.get(id)?.image ?? null,
      })),
      agent: agentOf(row),
      tagged: row.tagged,
      agentThread: threads.get(questionOf(row)) ?? null,
      viewOn: row.viewOn,
      source: row.source,
      deferredTo:
        waiting.get(row.taskId) === row.position ? row.deferredTo : null,
      approval: approvalOf(row.approval, authors),
      failure: failed(row.failure),
      connection: connecting(row.connectionAsk, authors),
      resumption: row.resumption,
      move: movedIn(row.move, row.movedTo, authors),
      suggestsClosing: row.suggestsClosing,
    };
  });
};

const byTask = (
  notes: readonly (InboxNote & { readonly taskId: string })[],
): Map<string, InboxNote[]> => {
  const trail = new Map<string, InboxNote[]>();

  for (const { taskId, ...note } of notes) {
    trail.set(taskId, [...(trail.get(taskId) ?? []), note]);
  }

  return trail;
};

export const trailsFor = async (
  db: DrizzleDatabase,
  people: PersonReaderPort,
  taskIds: readonly string[],
): Promise<Map<string, InboxNote[]>> => {
  if (taskIds.length === 0) {
    return new Map();
  }

  const rows = await db
    .select(NOTE_COLUMNS)
    .from(taskNote)
    .leftJoin(workStation, eq(workStation.stationId, taskNote.stationId))
    .leftJoin(
      deferredStation,
      eq(deferredStation.stationId, sql`${taskNote.deferredMove} ->> 'to'`),
    )
    .leftJoin(movedTo, eq(movedTo.stationId, sql`${taskNote.move} ->> 'to'`))
    .where(inArray(taskNote.taskId, [...taskIds]))
    .orderBy(asc(taskNote.taskId), asc(taskNote.position));

  return byTask(await inboxNotesOf(db, people, rows));
};

export const notesBetween = async (
  db: DrizzleDatabase,
  people: PersonReaderPort,
  taskId: string,
  from: number,
  to: number,
): Promise<InboxNote[]> => {
  const rows = await db
    .select(NOTE_COLUMNS)
    .from(taskNote)
    .leftJoin(workStation, eq(workStation.stationId, taskNote.stationId))
    .leftJoin(
      deferredStation,
      eq(deferredStation.stationId, sql`${taskNote.deferredMove} ->> 'to'`),
    )
    .leftJoin(movedTo, eq(movedTo.stationId, sql`${taskNote.move} ->> 'to'`))
    .where(
      and(eq(taskNote.taskId, taskId), between(taskNote.position, from, to)),
    )
    .orderBy(asc(taskNote.position));

  return (await inboxNotesOf(db, people, rows)).map(
    ({ taskId: _task, ...note }) => note,
  );
};

export const movesOf = async (
  db: DrizzleDatabase,
  people: PersonReaderPort,
  taskId: string,
): Promise<TaskMoveSummary[]> => {
  const rows = await db
    .select({
      position: taskNote.position,
      at: taskNote.at,
      move: taskNote.move,
      station: movedTo.name,
    })
    .from(taskNote)
    .leftJoin(movedTo, eq(movedTo.stationId, sql`${taskNote.move} ->> 'to'`))
    .where(and(eq(taskNote.taskId, taskId), isNotNull(taskNote.move)))
    .orderBy(asc(taskNote.position));
  const persons = await people.findMany(
    rows.flatMap((row) =>
      nonEmpty(row.move?.who) ? [UserId.of(row.move.who)] : [],
    ),
  );

  return rows.flatMap(({ move, ...row }) => {
    if (!move) {
      return [];
    }

    const who = move.who;
    const found = nonEmpty(who) ? persons.get(who) : undefined;

    return [
      {
        ...row,
        move,
        person: nonEmpty(who)
          ? { id: who, name: found?.name ?? '', image: found?.image ?? null }
          : null,
      },
    ];
  });
};

export const newestNotesFor = async (
  db: DrizzleDatabase,
  people: PersonReaderPort,
  taskIds: readonly string[],
): Promise<Map<string, InboxNote>> => {
  const named = [...new Set(taskIds)];

  if (named.length === 0) {
    return new Map();
  }

  const rows = await db
    .selectDistinctOn([taskNote.taskId], NOTE_COLUMNS)
    .from(taskNote)
    .leftJoin(workStation, eq(workStation.stationId, taskNote.stationId))
    .leftJoin(
      deferredStation,
      eq(deferredStation.stationId, sql`${taskNote.deferredMove} ->> 'to'`),
    )
    .leftJoin(movedTo, eq(movedTo.stationId, sql`${taskNote.move} ->> 'to'`))
    .where(inArray(taskNote.taskId, named))
    .orderBy(taskNote.taskId, desc(taskNote.position));

  return new Map(
    (await inboxNotesOf(db, people, rows)).map(
      ({ taskId, ...note }) => [taskId, note] as const,
    ),
  );
};

export interface NoteAt {
  readonly taskId: string;
  readonly position: number;
}

export const noteKey = (at: NoteAt): string => `${at.taskId}:${at.position}`;

export const notesAt = async (
  db: DrizzleDatabase,
  people: PersonReaderPort,
  at: readonly NoteAt[],
): Promise<Map<string, InboxNote>> => {
  if (at.length === 0) {
    return new Map();
  }

  const rows = await db
    .select(NOTE_COLUMNS)
    .from(taskNote)
    .leftJoin(workStation, eq(workStation.stationId, taskNote.stationId))
    .leftJoin(
      deferredStation,
      eq(deferredStation.stationId, sql`${taskNote.deferredMove} ->> 'to'`),
    )
    .leftJoin(movedTo, eq(movedTo.stationId, sql`${taskNote.move} ->> 'to'`))
    .where(
      or(
        ...at.map((each) =>
          and(
            eq(taskNote.taskId, each.taskId),
            eq(taskNote.position, each.position),
          ),
        ),
      ),
    );

  return new Map(
    (await inboxNotesOf(db, people, rows)).map(
      ({ taskId, ...note }) =>
        [noteKey({ taskId, position: note.position }), note] as const,
    ),
  );
};

const agentOf = (row: Pick<NoteRow, 'agentId' | 'agentName'>) =>
  nonEmpty(row.agentId) ? { id: row.agentId, name: row.agentName ?? '' } : null;

export type ConversationMark = Pick<
  InboxNote,
  | 'position'
  | 'kind'
  | 'readAt'
  | 'at'
  | 'station'
  | 'stationColor'
  | 'stationPosition'
  | 'runId'
  | 'failure'
  | 'agent'
>;

export interface MarkedNote extends ConversationMark {
  // Who opened or answered a question first, which reads it for everybody it asks. Null where nobody is known, as after an agent's answer.
  readonly readBy: string | null;
  readonly authorId: string | null;
}

export const marksFor = async (
  db: DrizzleDatabase,
  taskIds: readonly string[],
): Promise<Map<string, MarkedNote[]>> => {
  const named = [...new Set(taskIds)];
  const marks = new Map<string, MarkedNote[]>();

  if (named.length === 0) {
    return marks;
  }

  const rows = await db
    .select({
      taskId: taskNote.taskId,
      position: taskNote.position,
      kind: taskNote.kind,
      readAt: taskNote.readAt,
      readBy: taskNote.readBy,
      readByAt: taskNote.readByAt,
      authorId: taskNote.authorId,
      at: taskNote.at,
      station: taskNote.station,
      stationColor: workStation.color,
      stationPosition: workStation.position,
      runId: taskNote.runId,
      agentId: taskNote.agentId,
      agentName: taskNote.agentName,
      failure: taskNote.failure,
    })
    .from(taskNote)
    .leftJoin(workStation, eq(workStation.stationId, taskNote.stationId))
    .where(
      and(
        inArray(taskNote.taskId, named),
        or(
          inArray(taskNote.kind, [...TURNING_NOTE_KINDS]),
          isNotNull(taskNote.failure),
        ),
      ),
    )
    .orderBy(asc(taskNote.taskId), asc(taskNote.position));

  for (const { taskId, readByAt, agentId, agentName, ...row } of rows) {
    marks.set(taskId, [
      ...(marks.get(taskId) ?? []),
      {
        ...row,
        readBy: firstOpenerOf({ ...row, readByAt }),
        stationColor: row.stationColor ?? PLAIN_STATION_COLOR,
        stationPosition: row.stationPosition ?? 0,
        failure: failed(row.failure),
        agent: agentOf({ agentId, agentName }),
      },
    ]);
  }

  return marks;
};

export interface MarkedConversation<T> {
  readonly from: T;
  readonly to: T | null;
  readonly notes: readonly T[];
}

export const conversationsAmong = <T extends { kind: TaskNoteKind }>(
  notes: readonly T[],
): MarkedConversation<T>[] =>
  conversationsOf(notes.map((each) => each.kind)).flatMap((conversation) => {
    const from = conversation.from.noteIn(notes);

    return from
      ? [
          {
            from,
            to:
              conversation.to === null
                ? null
                : (conversation.to.noteIn(notes) ?? null),
            notes: notesIn(conversation, notes),
          },
        ]
      : [];
  });

export const foldedAround = (
  trail: readonly InboxNote[],
  shown: readonly InboxNote[],
): InboxFoldedVisit[] =>
  foldedVisits(trail, new Set(shown.map((note) => note.position))).flatMap(
    ({ notes, closing, answers, passedBack }) => {
      const first = firstOf(notes);
      const last = itemAt(notes, notes.length - 1);

      return first !== undefined && last !== undefined
        ? [
            {
              first,
              to: last.position,
              endedAt: last.at,
              closing,
              answers,
              passedBack,
            },
          ]
        : [];
    },
  );

export const stationsPerLine = async (
  db: DrizzleDatabase,
  lineIds: readonly string[],
): Promise<Map<string, number>> => {
  const counts = new Map<string, number>();
  const named = [...new Set(lineIds)];

  if (named.length === 0) {
    return counts;
  }

  const rows = await db
    .select({ lineId: workStation.lineId, stations: count() })
    .from(workStation)
    .where(inArray(workStation.lineId, named))
    .groupBy(workStation.lineId);

  for (const row of rows) {
    counts.set(row.lineId, row.stations);
  }

  return counts;
};

export const openAskOf = (note: {
  readonly approval: ApprovalRow | null;
  readonly connectionAsk: ConnectionAskRow | null;
}): OpenAsk => ({
  approval: note.approval
    ? {
        open: Approval.isPending(note.approval.status),
        askedOf: nonEmpty(note.approval.askedOf)
          ? UserId.of(note.approval.askedOf)
          : null,
      }
    : null,
  connectionAsk: note.connectionAsk
    ? {
        met: note.connectionAsk.met,
        personId: UserId.of(note.connectionAsk.personId),
      }
    : null,
});

export interface AwaitedReview {
  readonly conversationId: string;
  readonly ask: OpenAsk | null;
}

export const awaitedReviewsFor = async (
  db: DrizzleDatabase,
  taskIds: readonly string[],
): Promise<Map<string, AwaitedReview>> => {
  const named = [...new Set(taskIds)];
  const awaited = new Map<string, AwaitedReview>();

  if (named.length === 0) {
    return awaited;
  }

  const rows = await db
    .select({
      taskId: taskNote.taskId,
      position: taskNote.position,
      kind: taskNote.kind,
      approval: taskNote.approval,
      connectionAsk: taskNote.connectionAsk,
    })
    .from(taskNote)
    .where(
      and(
        inArray(taskNote.taskId, named),
        inArray(taskNote.kind, [...TURNING_NOTE_KINDS]),
      ),
    )
    .orderBy(asc(taskNote.taskId), asc(taskNote.position));

  const trails = new Map<string, Omit<(typeof rows)[number], 'taskId'>[]>();

  for (const { taskId, ...note } of rows) {
    trails.set(taskId, [...(trails.get(taskId) ?? []), note]);
  }

  for (const [taskId, trail] of trails) {
    const pending = pendingIn(trail);
    const from = pending?.from.noteIn(trail);

    if (from) {
      const ask = openAskIn(trail);

      awaited.set(taskId, {
        conversationId: ConversationId.of({
          taskId: TaskId.of(taskId),
          from: from.position,
        }).value,
        ask: ask && openAskOf(ask),
      });
    }
  }

  return awaited;
};

export const openHoldsFor = async (
  db: DrizzleDatabase,
  taskIds: readonly string[],
): Promise<Map<string, Pick<HeldFor, 'chat'>>> => {
  const named = [...new Set(taskIds)];

  if (named.length === 0) {
    return new Map();
  }

  const rows = await db
    .select({ taskId: taskHold.taskId, chatId: taskHold.chatId })
    .from(taskHold)
    .where(and(inArray(taskHold.taskId, named), isNull(taskHold.endedAt)));

  return new Map(
    rows.map((row) => [
      row.taskId,
      {
        chat: nonEmpty(row.chatId) ? ChatId.of(row.chatId) : null,
      },
    ]),
  );
};

type TrailNote = {
  taskId: string;
  position: number;
  kind: TaskNoteKind;
  runId: RunId | null;
};

export const reviewsBy = async (
  db: DrizzleDatabase,
  taskIds: readonly string[],
): Promise<Map<string, RunReview>> => {
  const named = [...new Set(taskIds)];
  const review = new Map<string, RunReview>();

  if (named.length === 0) {
    return review;
  }

  const rows = await db
    .select({
      taskId: taskNote.taskId,
      position: taskNote.position,
      kind: taskNote.kind,
      runId: taskNote.runId,
    })
    .from(taskNote)
    .where(inArray(taskNote.taskId, named))
    .orderBy(asc(taskNote.taskId), asc(taskNote.position));

  const trails = new Map<string, TrailNote[]>();

  for (const row of rows) {
    const notes = trails.get(row.taskId) ?? [];
    notes.push({
      taskId: row.taskId,
      position: row.position,
      kind: row.kind,
      runId: row.runId === null ? null : RunId.of(row.runId),
    });
    trails.set(row.taskId, notes);
  }

  for (const [taskId, trail] of trails) {
    for (const reviewed of reviewsIn(trail)) {
      review.set(reviewed.runId.value, {
        state: reviewed.state,
        conversationId: ConversationId.of({
          taskId: TaskId.of(taskId),
          from: reviewed.from.value,
        }).value,
      });
    }
  }

  return review;
};

export const taskRuns = and(
  eq(dispatch.kind, 'task'),
  isNull(dispatch.refused),
);

export const LATEST_RUN_FIRST = [desc(dispatch.orderedAt), desc(dispatch.id)];

export interface TaskPlace {
  readonly taskId: string;
  readonly stationId: string;
  readonly revision: number;
}

const PLACES_PER_QUERY = 200;

const latestRunsAmong = (db: DrizzleDatabase, places: readonly TaskPlace[]) =>
  db
    .selectDistinctOn([dispatch.taskId], {
      taskId: dispatch.taskId,
      id: dispatch.id,
    })
    .from(dispatch)
    .where(
      and(
        taskRuns,
        or(
          ...places.map((place) =>
            and(
              eq(dispatch.taskId, place.taskId),
              eq(dispatch.stationId, place.stationId),
              inArray(
                dispatch.taskRevision,
                Task.revisionsOfLatestRunHere(
                  TaskRevision.of(place.revision),
                ).map((revision) => revision.value),
              ),
            ),
          ),
        ),
      ),
    )
    .orderBy(dispatch.taskId, ...LATEST_RUN_FIRST);

export const latestRunsAtCurrentStation = async (
  db: DrizzleDatabase,
  places: readonly TaskPlace[],
): Promise<Map<string, string>> => {
  const distinct = [
    ...new Map(places.map((place) => [place.taskId, place])).values(),
  ];
  const batches = Array.from(
    { length: Math.ceil(distinct.length / PLACES_PER_QUERY) },
    (_, index) =>
      distinct.slice(index * PLACES_PER_QUERY, (index + 1) * PLACES_PER_QUERY),
  );
  const rows = (
    await Promise.all(batches.map((batch) => latestRunsAmong(db, batch)))
  ).flat();

  return new Map(
    rows.flatMap((row) =>
      nonEmpty(row.taskId) ? [[row.taskId, row.id] as const] : [],
    ),
  );
};

export const briefingsFor = async (
  db: DrizzleDatabase,
  runIds: readonly string[],
): Promise<Map<string, string>> => {
  const briefings = new Map<string, string>();
  const named = [...new Set(runIds)];

  if (named.length === 0) {
    return briefings;
  }

  const rows = await db
    .select({ id: dispatch.id, briefing: dispatch.briefing })
    .from(dispatch)
    .where(inArray(dispatch.id, named));

  for (const row of rows) {
    if (row.briefing !== null) {
      briefings.set(row.id, row.briefing);
    }
  }

  return briefings;
};
