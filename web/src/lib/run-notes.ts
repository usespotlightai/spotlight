import type { RunNotesResponseDto } from '@/lib/api';
import type { Attachment } from '@/lib/attachment';
import { t } from '@/lib/i18n';
import {
  type ConversationItem,
  type Note,
  type RunJournal,
  threadText,
} from '@/lib/inbox';
import type { Person } from '@/lib/person';
import {
  type Progress,
  type ShownProgress,
  type TeamRun,
  underway,
  waitsOnPerson,
} from '@/lib/run';

export type RunNotes = RunNotesResponseDto;

export type LatestRun = RunNotes['latestRun'];

export type OutgoingMessage = {
  readonly teamId: string;
  readonly runId: string;
  // The run whose page shows the conversation, when that is an earlier run.
  readonly shownRunId?: string;
  readonly taskId?: string;
  readonly body: string;
  readonly attachments: string[];
  readonly files: Attachment[];
  readonly coAuthors?: string[];
  readonly draftGeneration?: number;
  readonly answers?: boolean;
  readonly startsWork?: boolean;
  readonly stopsWork?: boolean;
};

export type MessageInFlight = OutgoingMessage & {
  readonly sentAt: number;
  readonly after?: number;
};

const CLOCK_SKEW_MS = 60_000;

const sameIds = (left: readonly string[], right: readonly string[]) => {
  const expected = new Set(right);

  return left.length === right.length && left.every((id) => expected.has(id));
};

// The last note that the person has seen, also when it is in a visit that the page folds.
export const lastSeenIn = ({
  notes,
  folded,
}: {
  readonly notes: readonly Pick<Note, 'position'>[];
  readonly folded: readonly { readonly to: number }[];
}): number =>
  Math.max(
    -1,
    ...notes.map((each) => each.position),
    ...folded.map((each) => each.to),
  );

type Shown = Pick<
  MessageInFlight,
  'body' | 'attachments' | 'files' | 'sentAt' | 'answers' | 'after'
>;

const stillOnTheirWay = <Message extends Shown>(
  notes: readonly Note[],
  inFlight: readonly Message[],
  me: Person | null,
): Message[] => {
  const matched = new Set<number>();

  return inFlight.filter((message) => {
    const body = message.body.trim();
    const saved = notes.find(
      (note) =>
        !matched.has(note.position) &&
        note.voice === 'person' &&
        note.author?.id === me?.id &&
        // The server writes a body for a message that has only files.
        (body === '' ? message.attachments.length > 0 : note.body === body) &&
        sameIds(
          note.attachments.map((each) => each.id),
          message.attachments,
        ) &&
        (message.after === undefined
          ? Date.parse(note.at) >= message.sentAt - CLOCK_SKEW_MS
          : note.position > message.after),
    );

    if (saved) {
      matched.add(saved.position);
    }

    return !saved;
  });
};

const UNCOLOURED = '#a3a8b0';

type NoteStation = Pick<Note, 'station' | 'stationColor' | 'stationPosition'>;

const notesOnTheirWay = (
  notes: readonly Note[],
  messages: readonly Shown[],
  me: Person | null,
  station: NoteStation,
): Note[] => {
  const after = notes.at(-1)?.position ?? -1;

  return messages.map((message, at) => ({
    ...station,
    position: after + 1 + at,
    kind: message.answers ? ('answered' as const) : ('message' as const),
    form: 'words' as const,
    voice: 'person' as const,
    runId: null,
    body: message.body,
    attachments: message.files,
    at: new Date(message.sentAt).toISOString(),
    author: me,
    agent: null,
    tagged: [],
    agentThread: null,
    viewOn: null,
    coAuthors: [],
    source: null,
    deferredTo: null,
    approval: null,
    failure: null,
    connection: null,
    resumption: null,
    move: null,
    suggestsClosing: false,
  }));
};

export const withAnswersInFlight = <
  Item extends NoteStation & { readonly notes: Note[] },
>(
  item: Item,
  inFlight: readonly Shown[],
  me: Person | null,
): Item => {
  const messages = stillOnTheirWay(item.notes, inFlight, me);

  return messages.length === 0
    ? item
    : {
        ...item,
        notes: [
          ...item.notes,
          ...notesOnTheirWay(item.notes, messages, me, {
            station: item.station,
            stationColor: item.stationColor,
            stationPosition: item.stationPosition,
          }),
        ],
      };
};

export const withMessagesInFlight = (
  conversation: RunNotes,
  inFlight: readonly MessageInFlight[],
  me: Person | null,
): RunNotes => {
  const messages = stillOnTheirWay(conversation.notes, inFlight, me);

  if (messages.length === 0) {
    return conversation;
  }

  return {
    ...conversation,
    progress:
      conversation.progress ??
      (messages.some((each) => each.startsWork === true) ? 'queued' : null),
    notes: [
      ...conversation.notes,
      ...notesOnTheirWay(conversation.notes, messages, me, {
        station: conversation.station?.name ?? '',
        stationColor: conversation.station?.color ?? UNCOLOURED,
        stationPosition: conversation.station?.position ?? 0,
      }),
    ],
  };
};

export const threadProgress = (
  latest: Pick<LatestRun, 'progress'> | null,
  conversation: Pick<RunNotes, 'progress'> | undefined,
): Progress | null =>
  latest?.progress === 'stopping'
    ? latest.progress
    : (conversation?.progress ?? null);

// The station as the page shows it. A run whose station was deleted has none left, so its agent stands in.
export const shownStation = (
  station: RunNotes['station'],
): ConversationItem['station'] => ({
  name: station?.name ?? t('runs.runNotes.unnamedAgent'),
  color: station?.color ?? UNCOLOURED,
  position: station?.position ?? 0,
  count: station?.count ?? 1,
});

export const conversationItemOf = (
  conversation: RunNotes,
  teamId: string,
  progress: ShownProgress | null,
): ConversationItem => ({
  id: conversation.runId,
  taskId: conversation.taskId,
  teamId,
  createdAt: conversation.createdAt,
  station: shownStation(conversation.station),
  progress,
  notes: conversation.notes,
  folded: conversation.folded,
});

export const followedOnAfter = (
  notes: readonly {
    readonly position: number;
    readonly runId: string | null;
  }[],
  runId: string,
): number | null => {
  const closesAt = lastNoteOf(notes, runId);

  return closesAt !== null && notes.some((note) => note.position > closesAt)
    ? closesAt
    : null;
};

export const lastNoteOf = (
  notes: readonly {
    readonly position: number;
    readonly runId: string | null;
  }[],
  runId: string,
): number | null =>
  notes.findLast((each) => each.runId === runId)?.position ?? null;

export const runThreadText = (
  conversation: RunNotes | undefined,
  run: TeamRun,
  ran: readonly RunJournal[],
): string =>
  threadText({
    briefing:
      conversation !== undefined && conversation.briefing !== ''
        ? conversation.briefing
        : [
            conversation?.title ?? run.taskTitle,
            conversation?.description ?? run.taskDescription,
          ]
            .filter(Boolean)
            .join('\n\n'),
    notes: conversation?.notes ?? [],
    ran,
    agent: run.station?.name ?? t('runs.runNotes.unnamedAgent'),
  });

export const stayedQuiet = (
  run: TeamRun,
  ran: readonly RunJournal[],
  journalFailed: boolean,
): boolean =>
  !underway(run) &&
  !waitsOnPerson(run) &&
  !journalFailed &&
  ran.every((each) => each.steps.length === 0);
