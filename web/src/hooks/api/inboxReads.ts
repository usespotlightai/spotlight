import type { QueryClient } from '@tanstack/react-query';

import { inboxKeys } from '@/hooks/api/useInbox';
import type { InboxEntry } from '@/lib/inbox';
import {
  type InboxPartRef,
  type NewInboxWrite,
  seenOf,
} from '@/lib/inbox-writes';

const readOf = (
  queryClient: QueryClient,
  slug: string,
  part: InboxPartRef | null,
  about: (entry: InboxEntry) => boolean,
): NewInboxWrite | null => {
  const entry = queryClient
    .getQueryData<InboxEntry[]>(inboxKeys.open(slug))
    ?.find(about);

  return entry
    ? {
        kind: 'read',
        slug,
        entry: { kind: entry.kind, id: entry.id },
        seen: seenOf(entry),
        part,
      }
    : null;
};

export const readOfPart = (
  queryClient: QueryClient,
  slug: string,
  part: InboxPartRef,
): NewInboxWrite | null =>
  readOf(
    queryClient,
    slug,
    part,
    (entry) =>
      entry.kind === 'task' && entry.parts.some((each) => each.id === part.id),
  );

export const readOfChat = (
  queryClient: QueryClient,
  slug: string,
  chatId: string,
): NewInboxWrite | null =>
  readOf(
    queryClient,
    slug,
    null,
    (entry) => entry.kind === 'chat' && entry.id === chatId,
  );
