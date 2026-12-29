import type { ArtifactResponseDto } from '@/lib/api';
import { publishedBy, type PublishedVersion } from '@/lib/artifact';
import {
  answersSomeone,
  type Chat,
  type ChatMessage,
  type ChatMoment,
  hiddenRunsOf,
  momentsOf,
} from '@/lib/chat';
import { sameDay } from '@/lib/day';
import type { JournalledRun, RunJournal } from '@/lib/inbox';
import type { Person } from '@/lib/person';
import { busyInTeamChat, type TeamAgent } from '@/lib/team-agent';

type LineKind = 'task-ended' | 'woke' | 'checked' | 'look-skipped' | 'renewed';

export type AgentMoment = Exclude<
  ChatMoment,
  { readonly kind: 'message' | LineKind }
>;

type LineMoment = Extract<ChatMoment, { readonly kind: LineKind }>;

type Entry = {
  readonly id: string;
  readonly at: string;
  // The message that a thread about this entry starts from. Null where none can start.
  readonly origin: number | null;
};

/** One thing in a conversation with a named agent. */
export type AgentEntry =
  | (Entry & {
      readonly kind: 'person';
      readonly message: ChatMessage;
      // Null in a private chat, where only one person writes.
      readonly signature: Person | null;
    })
  // Something outside, which nobody in the workspace wrote.
  | (Entry & { readonly kind: 'happened'; readonly message: ChatMessage })
  | (Entry & {
      readonly kind: 'agent';
      readonly runId: string | null;
      readonly moments: readonly AgentMoment[];
      readonly published: readonly PublishedVersion[];
      // Whether its run says nothing further down.
      readonly endsRun: boolean;
    })
  | (Entry & { readonly kind: 'line'; readonly moment: LineMoment });

const runOf = (moment: AgentMoment): string | null =>
  'message' in moment ? moment.message.runId : moment.runId;

const isLine = (moment: ChatMoment): moment is LineMoment =>
  moment.kind === 'task-ended' ||
  moment.kind === 'woke' ||
  moment.kind === 'checked' ||
  moment.kind === 'look-skipped' ||
  moment.kind === 'renewed';

// What an agent says has no place of its own, so a thread about it starts from what it answered.
const answeredBy = (
  messages: readonly ChatMessage[],
  runId: string | null,
  at: string,
): number | null => {
  const taken = messages.filter(
    (message) => runId !== null && message.takenUpBy === runId,
  );
  const before = taken.filter(
    (message) => Date.parse(message.at) <= Date.parse(at),
  );

  return before.at(-1)?.position ?? taken.at(0)?.position ?? null;
};

// Whoever wrote it is gone.
const NOBODY: Person = { id: '', name: '', image: null };

const entryOf = (moment: ChatMoment, { messages, scope }: Chat): AgentEntry => {
  const { key: id, at } = moment;

  if (moment.kind === 'message') {
    const { message } = moment;

    const written = { id, at, origin: message.position, message };

    return message.kind === 'happened'
      ? { ...written, kind: 'happened' }
      : {
          ...written,
          kind: 'person',
          signature: scope === 'private' ? null : (message.author ?? NOBODY),
        };
  }

  if (isLine(moment)) {
    return { kind: 'line', id, at, origin: null, moment };
  }

  const runId = runOf(moment);

  return {
    kind: 'agent',
    id,
    at,
    origin: answeredBy(messages, runId, at),
    runId,
    moments: [moment],
    published: [],
    endsRun: false,
  };
};

// What an agent says in one run belongs together until somebody else says something.
const joined = (entries: readonly AgentEntry[]): AgentEntry[] => {
  const all: AgentEntry[] = [];

  for (const entry of entries) {
    const last = all.at(-1);

    if (
      last?.kind === 'agent' &&
      entry.kind === 'agent' &&
      (entry.runId === null || entry.runId === last.runId)
    ) {
      all.splice(-1, 1, {
        ...last,
        moments: last.moments.concat(entry.moments),
      });
    } else {
      all.push(entry);
    }
  }

  return all;
};

type EntriesOf = {
  readonly chat: Chat;
  readonly journals: readonly RunJournal[];
  readonly runs: readonly JournalledRun[];
  readonly artifacts: readonly ArtifactResponseDto[];
  // Whether what the agent did shows as well as what it said.
  readonly work: boolean;
};

/** What happened in a conversation with a named agent, in order. */
export const agentEntriesOf = ({
  chat,
  journals,
  runs,
  artifacts,
  work,
}: EntriesOf): AgentEntry[] => {
  const hidden = hiddenRunsOf(chat);
  const shown = <Run extends { readonly runId: string }>(run: Run) =>
    !hidden.has(run.runId);
  const moments = momentsOf(
    chat.messages,
    journals.filter(shown),
    runs.filter(shown),
    chat.progress === 'in-progress' ? chat.runId : null,
  ).filter((moment) => work || moment.kind !== 'worked');
  const entries = joined(moments.map((moment) => entryOf(moment, chat)));

  return entries.map((entry, at) =>
    entry.kind === 'agent' &&
    entry.runId !== null &&
    !entries
      .slice(at + 1)
      .some((later) => later.kind === 'agent' && later.runId === entry.runId)
      ? {
          ...entry,
          published: publishedBy(artifacts, entry.runId),
          endsRun: true,
        }
      : entry,
  );
};

/** Whether it shows who wrote it, and when, above it. */
export const hasHeader = (entry: AgentEntry): boolean =>
  entry.kind === 'agent' ||
  (entry.kind === 'person' && entry.signature !== null);

/** The last entry of each place that a thread can start from. */
export const threadPlacesOf = (
  entries: readonly AgentEntry[],
): ReadonlyMap<number, string> =>
  new Map(
    entries.flatMap(({ origin, id }) =>
      origin === null ? [] : [[origin, id]],
    ),
  );

/** How many messages people and the agent wrote. */
export const replyCount = (entries: readonly AgentEntry[]): number =>
  entries.filter(
    (entry) =>
      entry.kind === 'person' ||
      (entry.kind === 'agent' &&
        entry.moments.some(
          (moment) => moment.kind !== 'pending' || moment.answers,
        )),
  ).length;

export type AgentTurn = {
  readonly entries: readonly [AgentEntry, ...AgentEntry[]];
  // Whether it is the first of its day.
  readonly newDay: boolean;
};

const answersAnother = (before: AgentEntry | undefined, entry: AgentEntry) =>
  before !== undefined &&
  before.origin !== null &&
  entry.origin !== null &&
  entry.origin !== before.origin;

/**
 * Entries by what the agent answers in them. A message has only its own answer
 * below it: a wake-up, a new day or the answer to another message opens
 * a turn of its own.
 */
export const turnsOf = (
  entries: readonly AgentEntry[],
  // When what stands above them was written, as in a thread.
  previousAt: string | null = null,
): AgentTurn[] => {
  const turns: AgentTurn[] = [];

  for (const entry of entries) {
    const turn = turns.at(-1);
    const before = turn?.entries.at(-1);
    const beforeAt = before?.at ?? previousAt;
    const newDay = beforeAt === null || !sameDay(beforeAt, entry.at);

    if (
      turn &&
      !newDay &&
      entry.kind === 'agent' &&
      !answersAnother(before, entry)
    ) {
      turns.splice(-1, 1, { ...turn, entries: [...turn.entries, entry] });
    } else {
      turns.push({ entries: [entry], newDay });
    }
  }

  return turns;
};

type ConversationActivity = {
  // How far it is with its answer. Null where nobody waits for one.
  readonly progress: Chat['progress'];
  readonly working: boolean;
  // What it said last, where it does nothing now.
  readonly resting: AgentEntry | undefined;
  readonly live: AgentMoment | null;
};

/** What an agent does now in a conversation. */
export const conversationActivityOf = (
  chat: Chat | undefined,
  entries: readonly AgentEntry[],
  agent: Pick<TeamAgent, 'mood' | 'inThread'>,
): ConversationActivity => {
  const progress = chat && answersSomeone(chat) ? chat.progress : null;
  const here = chat?.scope === 'main';
  const working = progress !== null || (here && busyInTeamChat(agent));
  const newest = entries.at(-1);
  const moment =
    newest?.kind === 'agent' && progress === 'in-progress'
      ? newest.moments.at(-1)
      : undefined;

  return {
    progress,
    working,
    resting:
      here && !working
        ? entries.findLast((entry) => entry.kind === 'agent')
        : undefined,
    live: moment?.kind === 'worked' ? moment : null,
  };
};
