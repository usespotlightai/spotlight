import type {
  FoldedVisitResponseDto,
  InboxChatResponseDto,
  InboxPartResponseDto,
  InboxItemResponseDto,
  InboxItemViewResponseDto,
  InboxNoticeResponseDto,
  InboxRunResponseDto,
  JournalledRunResponseDto,
  NoteResponseDto,
  RunJournalResponseDto,
  RunWaitingResponseDto,
  StationResponseDto,
} from '@/lib/api';
import { formatDate } from '@/lib/date-format';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import type { Person } from '@/lib/person';
import { plainPreview } from '@/lib/plain-preview';
import type { ShownProgress } from '@/lib/run';
import { offlineWordsOf, pausedWordsOf, quietHostsOf } from '@/lib/run-waiting';
import { teamPath } from '@/lib/team';
import { workspacePath } from '@/lib/workspace';

export type InboxItem = InboxItemResponseDto;

export type InboxItemView = InboxItemViewResponseDto;

export type InboxNotice = InboxNoticeResponseDto;

export type InboxRun = InboxRunResponseDto;

export type InboxChat = InboxChatResponseDto;

export type InboxPart = InboxPartResponseDto;

type InboxPartKind = InboxPart['kind'];

export type InboxEntry = InboxItem | InboxNotice | InboxRun | InboxChat;

// Acts on each part of a task's item. The task's conversations all write the
// one task, so they go one after another; requests go at the same time.
export const actOnParts = async (
  parts: readonly InboxPart[],
  act: (part: InboxPart) => Promise<unknown>,
): Promise<void> => {
  const conversations = parts.filter((part) => part.form === null);
  const requests = parts.filter((part) => part.form !== null);
  const inTurn = async () => {
    for (const part of conversations) {
      await act(part);
    }
  };

  await Promise.all([inTurn(), ...requests.map(act)]);
};

export type ResolvableEntry = InboxItem | InboxNotice | InboxChat;

export type Note = NoteResponseDto;

export type FoldedVisit = FoldedVisitResponseDto;

export type RunPrompt = {
  readonly runId: string;
  readonly text: string;
};

export const authorsOf = (note: Note): Person[] =>
  note.author ? [note.author, ...note.coAuthors] : note.coAuthors;

/** Whether a message shows who wrote it, and when, above it. */
export const signed = (note: Note): boolean =>
  authorsOf(note).length > 0 ||
  (note.voice === 'world' && note.source !== null);

export type ConversationItem = {
  readonly id: string;
  readonly taskId: string;
  readonly teamId: string | undefined;
  readonly about?: {
    readonly title: string;
    readonly description: string | null;
  };
  readonly createdAt: string;
  readonly station: {
    readonly name: string;
    readonly color: string;
    readonly position: number;
    readonly count: number;
  };
  readonly progress: ShownProgress | null;
  // Why its queued run waits.
  readonly waiting?: RunWaitingResponseDto | null;
  readonly resolved?: boolean;
  readonly notes: readonly Note[];
  readonly folded: readonly FoldedVisit[];
};

export type RunJournal = RunJournalResponseDto;

export type JournalledRun = JournalledRunResponseDto;

const latestAsk = (notes: readonly Note[]): Note | undefined =>
  notes.findLast((note) => note.kind === 'asked');

export const latestAskPosition = (notes: readonly Note[]): number | null =>
  latestAsk(notes)?.position ?? null;

const closesOrReopens = (note: Note): boolean =>
  note.form === 'resolved' || note.kind === 'reopened';

export const showsInThread = (note: Note): boolean => !closesOrReopens(note);

const NOTES_IN_FIRST_VIEW = 4;

export const runsShownFirst = (item: {
  readonly runId: string | null;
  readonly notes: readonly Note[];
}): (string | null)[] => [
  item.runId,
  ...item.notes
    .filter(showsInThread)
    .slice(-NOTES_IN_FIRST_VIEW)
    .map((note) => note.runId),
];

const answersTo = (notes: readonly Note[], runId: string): number[] => {
  const answers: number[] = [];
  let asked = false;

  for (const note of notes) {
    if (
      note.kind === 'answered' ||
      (note.voice === 'person' && !closesOrReopens(note))
    ) {
      if (asked) {
        answers.push(Date.parse(note.at));
      }
      asked = false;
    } else if (note.runId === runId) {
      asked = true;
    }
  }

  return answers;
};

const spanOf = (steps: readonly JournalStep[]): number => {
  const first = steps.at(0);
  const last = steps.at(-1);

  return first !== undefined && last !== undefined
    ? Date.parse(last.startedAt) + last.ms - Date.parse(first.startedAt)
    : 0;
};

export interface ThreadInput {
  readonly briefing: string | null;
  readonly notes: readonly Note[];
  readonly ran: readonly RunJournal[];
  readonly agent: string;
}

const ANOTHER_TOOL = t('inbox.inbox.unknownTool');

const authorOf = (note: Note): string => {
  if (note.voice === 'person') {
    return note.author?.name ?? t('inbox.inbox.unknownAuthor');
  }
  if (note.voice === 'world') {
    return ANOTHER_TOOL;
  }
  if (note.agent) {
    return note.agent.name;
  }
  return note.station;
};

const entryOf = (author: string, text: string): string =>
  `${author}:\n${text.trim()}`;

export const threadText = ({
  briefing,
  notes,
  ran,
  agent,
}: ThreadInput): string => {
  const noteEntries = notes
    .filter((note) => note.body.trim() !== '')
    .map((note) => entryOf(authorOf(note), note.body));
  const messageEntries =
    noteEntries.length > 0
      ? []
      : ran
          .flatMap((journal) => journal.steps)
          .filter((step) => step.kind === 'message' && step.text.trim() !== '')
          .map((step) => entryOf(agent, step.text));

  return [
    ...(briefing !== null && briefing.trim() !== ''
      ? [entryOf(t('inbox.inbox.briefing'), briefing)]
      : []),
    ...noteEntries,
    ...messageEntries,
  ].join('\n\n');
};

export const lastNoteAt = (
  notes: readonly Note[],
  ran: readonly RunJournal[],
): string | null =>
  notes.findLast((note) => note.body.trim() !== '')?.at ??
  ran
    .flatMap((journal) => journal.steps)
    .findLast((step) => step.kind === 'message' && step.text.trim() !== '')
    ?.startedAt ??
  null;

export const workedOn = (
  worked: readonly RunJournal[],
  notes: readonly Note[],
  runId: string | null,
  at: string | null = null,
): RunJournal[] => {
  const ran = worked.filter((each) => each.runId === runId);
  const answers = nonEmpty(runId) ? answersTo(notes, runId) : [];

  if (answers.length === 0) {
    return ran;
  }

  const when = at === null ? Number.POSITIVE_INFINITY : Date.parse(at);
  const from =
    answers.findLast((answer) => answer <= when) ?? Number.NEGATIVE_INFINITY;
  const until =
    answers.find((answer) => answer > when) ?? Number.POSITIVE_INFINITY;
  const inside = (moment: number) => moment >= from && moment < until;

  return ran.flatMap((journal) => {
    if (journal.steps.length === 0) {
      const began = journal.marks.startedAt;

      return (
        nonEmpty(began)
          ? inside(Date.parse(began))
          : until === Number.POSITIVE_INFINITY
      )
        ? [journal]
        : [];
    }

    const steps = journal.steps.filter((step) =>
      inside(Date.parse(step.startedAt)),
    );

    if (steps.length === journal.steps.length) {
      return [journal];
    }

    return steps.length === 0 ? [] : [{ ...journal, steps, ms: spanOf(steps) }];
  });
};

export const formatShortDuration = (ms: number): string => {
  if (ms < 1_000) {
    return t('common.duration.milliseconds', { milliseconds: ms });
  }

  const total = Math.round(ms / 1_000);

  if (total < 60) {
    return t('common.duration.seconds', { seconds: total });
  }
  if (total < 3_600) {
    const seconds = total % 60;
    const minutes = (total - seconds) / 60;

    return seconds
      ? t('common.duration.minutesSeconds', { minutes, seconds })
      : t('common.duration.minutes', { minutes });
  }

  const minutes = Math.round(total / 60) % 60;
  const hours = Math.floor(Math.round(total / 60) / 60);

  return minutes
    ? t('common.duration.hoursMinutes', { hours, minutes })
    : t('common.duration.hours', { hours });
};

export const counted = (tokens: number): string => {
  if (tokens < 1_000) {
    return `${tokens}`;
  }
  if (Math.round(tokens / 100) < 10_000) {
    return `${Math.round(tokens / 100) / 10}k`;
  }

  return `${Math.round(tokens / 100_000) / 10}M`;
};

const bareAmount = (amount: number): string =>
  amount > 0 && amount < 0.01 ? amount.toFixed(4) : amount.toFixed(2);

export const spentOn = (cost: number | null): string =>
  cost === null ? '–' : `$${bareAmount(cost)}`;

export const spentIn = (amount: number, currency: string): string =>
  currency === 'USD' ? spentOn(amount) : `${amount.toFixed(2)} ${currency}`;

export const amountIn = (amount: number, currency: string | null): string =>
  currency === null ? bareAmount(amount) : spentIn(amount, currency);

export type JournalStep = RunJournalResponseDto['steps'][number];

export const shortTimeOf = (at: string): string =>
  formatDate(new Date(at), {
    hour: 'numeric',
    minute: '2-digit',
  });

export const openedAt = (at: string): string => {
  const opened = new Date(at);
  const time = formatDate(opened, {
    hour: 'numeric',
    minute: '2-digit',
  });

  const today = new Date();
  const sameDay = opened.toDateString() === today.toDateString();

  if (sameDay) {
    return t('inbox.inbox.todayAt', { time });
  }

  const day = formatDate(opened, {
    month: 'short',
    day: 'numeric',
    ...(opened.getFullYear() === today.getFullYear()
      ? {}
      : { year: 'numeric' }),
  });

  return t('inbox.inbox.dayAt', { day, time });
};

export const ARRIVING =
  'motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:duration-300 motion-safe:ease-out';

export const STICKY_AT_TOP =
  'sticky top-0 z-10 -mx-3 bg-surface pt-2 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-6 after:bg-gradient-to-b after:from-surface after:to-transparent @max-xl/pane:static @max-xl/pane:after:hidden [@media(max-height:520px)]:static [@media(max-height:520px)]:after:hidden';

export const inboxPath = (slug: string): string => `/w/${slug}/inbox`;

export const inboxItemPath = (
  slug: string,
  id: string,
  runId?: string,
): string =>
  `${inboxPath(slug)}/${encodeURIComponent(id)}${
    nonEmpty(runId) ? `?run=${encodeURIComponent(runId)}` : ''
  }`;

export const inboxRunPath = (
  slug: string,
  teamId: string,
  runId: string,
): string =>
  `${inboxPath(slug)}/teams/${encodeURIComponent(teamId)}/runs/${encodeURIComponent(runId)}`;

export const inboxChatPath = (
  slug: string,
  teamId: string,
  chatId: string,
): string =>
  `${inboxPath(slug)}/teams/${encodeURIComponent(teamId)}/chats/${encodeURIComponent(chatId)}`;

type LiveSession = Pick<RunJournal, 'activity' | 'background'>;

const inProgressWordsOf = (station: string, session?: LiveSession): string => {
  if (session?.activity === 'needs-action') {
    return t('inbox.inbox.activity.needsAction', { station });
  }
  if (session?.activity === 'waiting-for-background') {
    return t('inbox.inbox.activity.waitingForBackground', { station });
  }
  return t('inbox.inbox.activity.working', { station });
};

export const workingWordsOf = (
  progress: ShownProgress,
  station: string,
  session?: LiveSession,
): string => {
  if (progress === 'queued') {
    return t('inbox.inbox.activity.queued', { station });
  }
  if (progress === 'in-progress') {
    return inProgressWordsOf(station, session);
  }

  return progress === 'finishing'
    ? t('inbox.inbox.activity.finishing')
    : t('inbox.inbox.activity.stopping');
};

export const noticePath = (slug: string, id: string): string =>
  `${inboxPath(slug)}/notices/${encodeURIComponent(id)}`;

// A notice about the whole workspace has no team, and its link leads within the workspace.
export const noticeLinkPath = (slug: string, notice: InboxNotice): string =>
  `${
    notice.teamId === null ? workspacePath(slug) : teamPath(slug, notice.teamId)
  }/${notice.link.replace(/^\/+/, '')}`;

export const followed = (entry: InboxEntry): boolean =>
  (entry.kind === 'task' || entry.kind === 'run') &&
  entry.standing === 'following';

export const resolvable = (entry: InboxEntry): entry is ResolvableEntry =>
  entry.kind === 'task' || entry.kind === 'notice'
    ? entry.resolvable
    : entry.kind !== 'run' && !entry.resolved;

export const reopenable = (entry: InboxEntry): entry is ResolvableEntry =>
  entry.reopenable;

export const entryKey = (entry: InboxEntry): string =>
  `${entry.kind}:${entry.id}`;

export const runPreviewOf = (run: InboxRun): string => {
  const queued = run.progress === 'queued';
  const quiet = queued ? quietHostsOf(run.waiting) : null;
  const paused = queued ? pausedWordsOf(run.waiting) : null;

  if (paused !== null) {
    return paused;
  }

  return quiet
    ? offlineWordsOf(quiet, 'run')
    : workingWordsOf(run.progress, run.station);
};

export const chatPreviewOf = (chat: InboxChat): string => {
  const queued = chat.progress === 'queued';
  const quiet = queued ? quietHostsOf(chat.waiting) : null;
  const paused = queued ? pausedWordsOf(chat.waiting) : null;

  if (paused !== null) {
    return paused;
  }
  if (quiet) {
    return offlineWordsOf(quiet, 'chat');
  }
  if (chat.progress) {
    return workingWordsOf(chat.progress, t('inbox.inbox.agent'));
  }
  if (chat.resolved) {
    return t('inbox.inbox.chatResolved');
  }

  return chat.openProposals > 0
    ? t('inbox.inbox.openProposals', {
        count: chat.openProposals,
      })
    : t('inbox.inbox.waitingForYou');
};

export const NOTICE_POINTS_LABEL = t('inbox.inbox.details');

export const GONE_FROM_INBOX = t('inbox.inbox.noLongerWaiting');

export const noticePreviewOf = (notice: InboxNotice): string =>
  plainPreview(notice.points[0] ?? '');

export const shownAt = (
  notes: readonly Note[],
  runId: string | null,
): number | null =>
  notes.find((note) => nonEmpty(runId) && note.runId === runId)?.position ??
  null;

const askedBody = (item: InboxItem): string | null => {
  const asked = item.lastNote;

  if (!asked) {
    return null;
  }

  // The station name can go in front of these words, so remove the marks
  // first: a heading mark is then no longer at the start of the line.
  return plainPreview(
    asked.form === 'setup' ? (item.description ?? '') : asked.body,
  );
};

const waitingPreviewOf = (
  item: InboxItem,
  kind: InboxPartKind,
  count: number,
): string => {
  switch (kind) {
    case 'question':
    case 'failure': {
      const body = askedBody(item);

      if (body === null) {
        return t('inbox.inbox.waitingAt', { station: item.station });
      }

      // Only a note the station wrote is its question; a person's answer or
      // a note from outside Spotlight is shown as it is.
      if (item.lastNote?.voice !== 'station') {
        return body;
      }

      return kind === 'failure'
        ? t('inbox.inbox.stationStopped', { station: item.station, body })
        : t('inbox.inbox.stationAsks', { station: item.station, body });
    }
    case 'memories':
      return t('inbox.inbox.opened.memories', { count });
    case 'alert':
      return t('inbox.inbox.opened.alert', { count });
    case 'proposals':
      return t('inbox.inbox.opened.proposals', { count });
  }
};

const settledPreviewOf = (item: InboxItem, part: InboxPart): string => {
  switch (part.kind) {
    case 'question':
    case 'failure':
      return (
        askedBody(item) ?? t('inbox.inbox.waitingAt', { station: item.station })
      );
    case 'memories':
      return t('inbox.inbox.decided.memories');
    case 'alert':
      return t('inbox.inbox.decided.alert');
    case 'proposals':
      return t('inbox.inbox.decided.proposals');
  }
};

const shownPartOf = (item: InboxItem): InboxPart | undefined =>
  item.parts.find((part) => part.id === item.conversationId) ??
  item.parts.findLast((part) => part.open) ??
  item.parts.at(-1);

export const previewOf = (item: InboxItem): string => {
  if (item.latest) {
    return waitingPreviewOf(item, item.latest.kind, item.latest.count);
  }

  const shown = shownPartOf(item);

  if (!shown) {
    return (
      askedBody(item) ?? t('inbox.inbox.waitingAt', { station: item.station })
    );
  }

  // Nothing waits on a person: the latest note, or how its parts settled.
  return shown.open
    ? (askedBody(item) ?? t('inbox.inbox.waitingAt', { station: item.station }))
    : settledPreviewOf(item, shown);
};

const RESOLVED_COUNT_CAP = 50;

export const resolvedCountOf = (shown: number, more: boolean): string =>
  shown > RESOLVED_COUNT_CAP || (more && shown >= RESOLVED_COUNT_CAP)
    ? `${RESOLVED_COUNT_CAP}+`
    : `${shown}${more ? '+' : ''}`;

export const unreadCountOf = (entries: readonly InboxEntry[]): number =>
  entries.reduce((sum, entry) => sum + entry.unreadCount, 0);

export type InboxRequestPart = InboxPart & {
  readonly form: NonNullable<InboxPart['form']>;
};

export const requestPartsOf = (item: InboxItem): InboxRequestPart[] =>
  item.parts.filter((part): part is InboxRequestPart => part.form !== null);

const openRunsOf = (item: InboxItem, form: InboxPart['form']): string[] =>
  item.parts.flatMap((part) =>
    part.open && part.form === form && nonEmpty(part.about) ? [part.about] : [],
  );

export const proposingRunsOf = (item: InboxItem): string[] =>
  openRunsOf(item, 'task-proposals');

export const rememberingRunsOf = (item: InboxItem): string[] =>
  openRunsOf(item, 'memories');

export const conversationClosed = (
  item: InboxItem,
  conversationId: string,
): boolean =>
  !item.parts.some((part) => part.id === conversationId && part.open);

export const firstUnreadNoteOf = (item: InboxItem): number | null =>
  item.firstUnread && item.firstUnread.partId === item.conversationId
    ? item.firstUnread.position
    : null;

type AnsweredStation = Pick<StationResponseDto, 'name' | 'harness'>;

export const answerPlaceholder = (
  station: string,
  stations: readonly AnsweredStation[] | undefined,
): string => {
  const at = stations?.find((each) => each.name === station);

  return at && !nonEmpty(at.harness)
    ? t('inbox.inbox.noAgentToAnswer', { station })
    : t('inbox.inbox.agentReadsAnswer', { station });
};
