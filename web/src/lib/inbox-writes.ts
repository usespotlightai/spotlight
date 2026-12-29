import type { SendChatMessageRequestDto } from '@/lib/api';
import type { SentMessage } from '@/lib/chat';
import type { InboxEntry } from '@/lib/inbox';
import type { OutgoingMessage } from '@/lib/run-notes';

type Message = {
  readonly body: string;
  readonly attachments: string[];
};

type OnEntry = {
  readonly slug: string;
  readonly entry: { readonly kind: InboxEntry['kind']; readonly id: string };
  readonly seen: string;
};

export type InboxPartRef = { readonly id: string; readonly request: boolean };

// The server holds a late message back when somebody else wrote after what the person saw.
type InTask = Message & { readonly after: number };

type RunMessageWrite = InTask &
  OutgoingMessage & { readonly kind: 'run-message'; readonly sentAt: number };

// The run is the task's last one, whose conversation shows the message.
type TaskMessageWrite = InTask &
  OutgoingMessage & {
    readonly kind: 'task-message';
    readonly taskId: string;
    readonly stationId: string;
    readonly sentAt: number;
  };

type AnswerWrite = InTask & {
  readonly kind: 'answer';
  readonly slug: string;
  readonly itemId: string;
  readonly taskId: string;
  readonly files: OutgoingMessage['files'];
  readonly coAuthors?: string[];
  readonly draftGeneration?: number;
  readonly sentAt: number;
};

type ResolveWrite = OnEntry & {
  readonly kind: 'resolve';
  readonly requestIds: readonly string[];
  // What was open, also what the person cannot resolve.
  readonly openIds: readonly string[];
};

export type NewInboxWrite =
  | RunMessageWrite
  | TaskMessageWrite
  | AnswerWrite
  | (Message & {
      readonly kind: 'chat-message';
      readonly shown: SentMessage;
      readonly after: number;
      readonly sentAt: number;
      readonly teamId: string;
      readonly chatId: string;
      readonly model?: SendChatMessageRequestDto['model'];
      readonly effort?: SendChatMessageRequestDto['effort'];
      readonly timeZone?: string;
    })
  | (OnEntry & {
      readonly kind: 'read';
      readonly part: InboxPartRef | null;
    })
  | ResolveWrite;

export type InboxWrite = NewInboxWrite & { readonly id: string };

export type MessageWrite = Extract<NewInboxWrite, Message>;

export const isMessage = (write: NewInboxWrite): write is MessageWrite =>
  write.kind !== 'read' && write.kind !== 'resolve';

const conversationOf = (write: MessageWrite): string => {
  switch (write.kind) {
    case 'chat-message':
      return write.chatId;
    case 'answer':
      return write.taskId;
    case 'run-message':
      return write.taskId ?? write.runId;
    case 'task-message':
      return write.taskId;
  }
};

export const inOneConversation = (
  one: NewInboxWrite,
  other: NewInboxWrite,
): boolean =>
  isMessage(one) &&
  isMessage(other) &&
  conversationOf(one) === conversationOf(other);

// A read mark is not something that a person waits for, so nothing tells them about it.
export const isToldAbout = (write: NewInboxWrite): boolean =>
  write.kind !== 'read';

// A value that changes when an inbox entry has something new for the person.
export const seenOf = (entry: InboxEntry): string => {
  switch (entry.kind) {
    case 'task':
    case 'notice':
    case 'run':
      return entry.askedAt;
    case 'chat':
      return JSON.stringify([
        entry.askedAt,
        entry.progress !== null,
        entry.openProposals,
      ]);
  }
};

// The requests of a late resolve that are still open. Null when the entry has something that the person did not see.
export const stillToResolve = (
  entry: InboxEntry,
  {
    seen,
    requestIds,
    openIds,
  }: Pick<ResolveWrite, 'seen' | 'requestIds' | 'openIds'>,
): readonly string[] | null => {
  if (seenOf(entry) !== seen) {
    return null;
  }

  if (entry.kind !== 'task') {
    return requestIds;
  }

  const seenOpen = new Set(openIds);
  const open = new Set(
    entry.parts.filter((each) => each.open).map((each) => each.id),
  );

  return [...open].every((id) => seenOpen.has(id))
    ? requestIds.filter((id) => open.has(id))
    : null;
};
