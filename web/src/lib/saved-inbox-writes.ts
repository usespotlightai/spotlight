import type { QueryClient } from '@tanstack/react-query';

import { chatKeys } from '@/hooks/api/useChats';
import { inboxKeys } from '@/hooks/api/useInbox';
import { runNotesKeys } from '@/hooks/api/useRunNotes';
import { teamRunKeys } from '@/hooks/api/useTeamRuns';
import {
  answerInboxItem,
  listInbox,
  markInboxChatRead,
  markInboxItemRead,
  markInboxRequestRead,
  resolveInboxChat,
  resolveInboxNotice,
  resolveInboxRequest,
  sendChatMessage,
  sendMessage,
  sendTaskMessage,
} from '@/lib/api';
import {
  filesArrived,
  forgetOnDevice,
  uploadFromDevice,
  watchDeviceFiles,
} from '@/lib/device-files';
import { t } from '@/lib/i18n';
import type { InboxEntry } from '@/lib/inbox';
import {
  type InboxWrite,
  inOneConversation,
  isMessage,
  type MessageWrite,
  type NewInboxWrite,
  seenOf,
  stillToResolve,
} from '@/lib/inbox-writes';
import { queryCacheOwner } from '@/lib/query-cache';
import {
  ANSWER_WITHIN_MS,
  betweenTabs,
  inOneTab,
  perOwner,
  retryAfterMs,
  savedInBrowser,
  sentBy,
  unreachable,
  whenAny,
  whenReachable,
} from '@/lib/saved-queue';
import { toast } from '@/lib/toast';
import {
  refusalOf,
  tellUnsent,
  type UnsentMessage,
} from '@/lib/unsent-message';
import {
  createWriteQueue,
  type Sending,
  type WriteQueue,
  type WriteResult,
} from '@/lib/write-queue';

const STORAGE_KEY = 'spotlight:inbox-writes';

const CONVERSATION_CHANGED = t('common.savedInboxWrites.conversationChanged');

const optionsFor = (owner: string | null) =>
  ({
    signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
    throwOnError: true,
    ...sentBy(owner),
  }) as const;

const openEntry = async (
  { slug, entry }: Extract<InboxWrite, { kind: 'read' | 'resolve' }>,
  owner: string | null,
): Promise<InboxEntry | undefined> => {
  let before: string | undefined;

  do {
    const { data } = await listInbox({
      ...optionsFor(owner),
      path: { slug },
      query: { state: 'open', before },
    });
    const found = data.items.find(
      (each) => each.kind === entry.kind && each.id === entry.id,
    );

    if (found) {
      return found;
    }

    before = data.next ?? undefined;
  } while (before !== undefined);

  return undefined;
};

const requestMessage = async (
  write: Extract<InboxWrite, MessageWrite>,
  owner: string | null,
  late: boolean,
): Promise<void> => {
  const { id, kind, body, attachments } = write;
  const options = optionsFor(owner);

  if (kind === 'chat-message') {
    const { teamId, chatId, model, effort, timeZone } = write;
    await sendChatMessage({
      ...options,
      path: { teamId, chatId },
      body: { id, body, attachments, model, effort, timeZone },
    });
    return;
  }

  const { coAuthors, draftGeneration, after } = write;
  const message = {
    id,
    body,
    attachments,
    coAuthors,
    // By now a newer draft can be on the task, and a late message must not clear it.
    ...(late ? { after } : { draftGeneration }),
  };

  if (kind === 'run-message') {
    const { teamId, runId } = write;
    await sendMessage({ ...options, path: { teamId, runId }, body: message });
    return;
  }

  if (kind === 'task-message') {
    const { teamId, taskId, stationId } = write;
    await sendTaskMessage({
      ...options,
      path: { teamId, taskId },
      body: { ...message, ...(late && { stationId }) },
    });
    return;
  }

  const { slug, itemId } = write;
  await answerInboxItem({ ...options, path: { slug, itemId }, body: message });
};

const requestRead = async (
  { slug, entry, part }: Extract<InboxWrite, { kind: 'read' }>,
  owner: string | null,
): Promise<void> => {
  const options = optionsFor(owner);

  if (part === null) {
    await markInboxChatRead({ ...options, path: { slug, chatId: entry.id } });
  } else if (part.request) {
    await markInboxRequestRead({
      ...options,
      path: { slug, requestId: part.id },
    });
  } else {
    await markInboxItemRead({ ...options, path: { slug, itemId: part.id } });
  }
};

const requestResolve = async (
  { slug, entry }: Extract<InboxWrite, { kind: 'resolve' }>,
  requestIds: readonly string[],
  owner: string | null,
): Promise<void> => {
  const options = optionsFor(owner);

  if (entry.kind === 'chat') {
    await resolveInboxChat({ ...options, path: { slug, chatId: entry.id } });
  } else if (entry.kind === 'notice') {
    await resolveInboxNotice({
      ...options,
      path: { slug, noticeId: entry.id },
    });
  } else {
    await Promise.all(
      requestIds.map(async (requestId) =>
        resolveInboxRequest({ ...options, path: { slug, requestId } }),
      ),
    );
  }
};

const sendingFor =
  (owner: string | null) =>
  async (write: InboxWrite, { late }: Sending): Promise<null> => {
    if (isMessage(write)) {
      await requestMessage(write, owner, late);
      void forgetOnDevice(write.attachments);
      return null;
    }

    const entry = late ? await openEntry(write, owner) : undefined;

    if (late && entry === undefined) {
      return null;
    }

    if (write.kind === 'read') {
      if (entry === undefined || seenOf(entry) === write.seen) {
        await requestRead(write, owner);
      }
      return null;
    }

    const requestIds =
      entry === undefined ? write.requestIds : stillToResolve(entry, write);

    if (requestIds === null) {
      throw new Error(CONVERSATION_CHANGED);
    }

    await requestResolve(write, requestIds, owner);
    return null;
  };

const filesOf = (write: MessageWrite): UnsentMessage['files'] =>
  write.kind === 'chat-message' ? write.shown.attachments : write.files;

const refusedLateFor =
  (owner: string | null) =>
  (write: InboxWrite, error: unknown): void => {
    if (isMessage(write)) {
      tellUnsent(owner, { body: write.body, files: filesOf(write) }, error);
    } else if (write.kind === 'resolve') {
      toast.add({
        type: 'error',
        timeout: 0,
        title: t('common.savedInboxWrites.notResolved'),
        description: refusalOf(error),
      });
    }
  };

class NotReadError extends Error {}

const refreshed = async (queryClient: QueryClient): Promise<void> => {
  const touched = [
    inboxKeys.all,
    runNotesKeys.all,
    teamRunKeys.all,
    chatKeys.each,
    chatKeys.all,
  ];

  await Promise.all(
    touched.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );

  // A read that fails or pauses ends without an error here, and the page still lacks the message.
  const unread = touched
    .flatMap((queryKey) =>
      queryClient.getQueryCache().findAll({ queryKey, type: 'active' }),
    )
    .some(
      ({ state }) =>
        state.isInvalidated &&
        (state.error === null || unreachable(state.error)),
    );

  if (unread) {
    throw new NotReadError();
  }
};

type SavedInboxWrites = Omit<WriteQueue<InboxWrite>, 'put'> & {
  readonly keep: (
    write: NewInboxWrite,
    options: { readonly sentBefore: boolean },
  ) => Promise<WriteResult>;
};

const createSavedInboxWrites = (
  queryClient: QueryClient,
  owner: string | null,
): SavedInboxWrites => {
  const name = `${STORAGE_KEY}:${owner ?? ''}`;
  const tab = crypto.randomUUID();
  const { put, ...queue } = createWriteQueue<InboxWrite, null>({
    tab,
    storage: savedInBrowser({ key: name, lasting: owner !== null, tab }),
    channel: betweenTabs(name),
    alone: inOneTab(name),
    send: sendingFor(owner),
    ready: async (write) =>
      !isMessage(write) || filesArrived(write.attachments),
    waitsFor: inOneConversation,
    unreachable: (error) => error instanceof NotReadError || unreachable(error),
    refresh: async () => refreshed(queryClient),
    answered: () => undefined,
    rebased: (later) => later,
    fallsWith: () => false,
    refusedLate: refusedLateFor(owner),
    retryAfterMs,
    onReachable: whenAny(whenReachable, watchDeviceFiles),
  });

  return {
    ...queue,
    keep: (write, { sentBefore }) => {
      if (write.kind === 'read') {
        queryClient.setQueryData<InboxEntry[]>(
          inboxKeys.open(write.slug),
          (entries) =>
            entries?.map((each) =>
              each.kind === write.entry.kind && each.id === write.entry.id
                ? { ...each, unread: false, unreadCount: 0 }
                : each,
            ),
        );
      }

      return put(
        { ...write, id: crypto.randomUUID() },
        { mayWait: true, sentBefore },
      );
    },
  };
};

export const savedInboxWrites = perOwner(createSavedInboxWrites);

type Composer = {
  readonly stillOpen: () => boolean;
  readonly message: UnsentMessage;
};

const NO_COMPOSER: Composer = {
  stillOpen: () => true,
  message: { body: '', files: [] },
};

export type SendResult = WriteResult | 'direct' | 'refused';

// Without a write to keep, or without a known person, the request goes out once and is never sent late.
export const sentOrKept = async (
  queryClient: QueryClient,
  write: NewInboxWrite | null,
  request: (sender: ReturnType<typeof sentBy>) => Promise<void>,
  { stillOpen, message }: Composer = NO_COMPOSER,
): Promise<SendResult> => {
  const owner = queryCacheOwner();
  const { kept, keep } = savedInboxWrites(queryClient);

  const send = async () => {
    const ids = message.files.map((each) => each.id);

    await uploadFromDevice(ids);
    await request(sentBy(owner));
    void forgetOnDevice(ids);
  };

  // The composer that would show the words again can be gone by now.
  const refused = (error: unknown): SendResult => {
    if (stillOpen()) {
      throw error;
    }

    tellUnsent(owner, message, error);
    return 'refused';
  };

  if (write === null || owner === null) {
    try {
      await send();
      return 'direct';
    } catch (error) {
      return refused(error);
    }
  }

  // A message is saved first, so that a page that closes during the request does not lose it.
  if (isMessage(write)) {
    try {
      return await keep(write, { sentBefore: false });
    } catch (error) {
      return refused(error);
    }
  }

  if (kept().length > 0) {
    return keep(write, { sentBefore: false });
  }

  try {
    await send();
    return 'direct';
  } catch (error) {
    if (!unreachable(error)) {
      throw error;
    }

    return keep(write, { sentBefore: true });
  }
};
