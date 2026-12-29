import {
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';

import { patchInboxEntry } from '@/hooks/api/inboxEntryPatch';
import { inboxKeys } from '@/hooks/api/useInbox';
import {
  resolveInboxChat,
  resolveInboxItem,
  resolveInboxNotice,
  resolveInboxRequest,
} from '@/lib/api';
import { actOnParts, type InboxPart, type ResolvableEntry } from '@/lib/inbox';
import { type NewInboxWrite, seenOf } from '@/lib/inbox-writes';
import { type SendResult, sentOrKept } from '@/lib/saved-inbox-writes';
import type { sentBy } from '@/lib/saved-queue';

type ResolveInboxEntryInput = {
  slug: string;
  entry: ResolvableEntry;
};

type Sender = ReturnType<typeof sentBy>;

const resolvingPart = (slug: string, part: InboxPart, sender: Sender) =>
  part.form === null
    ? resolveInboxItem({
        ...sender,
        path: { slug, itemId: part.id },
        throwOnError: true,
      })
    : resolveInboxRequest({
        ...sender,
        path: { slug, requestId: part.id },
        throwOnError: true,
      });

const resolving = async (
  { slug, entry }: ResolveInboxEntryInput,
  sender: Sender,
) => {
  if (entry.kind === 'chat') {
    return resolveInboxChat({
      ...sender,
      path: { slug, chatId: entry.id },
      throwOnError: true,
    });
  }

  if (entry.kind === 'notice') {
    return resolveInboxNotice({
      ...sender,
      path: { slug, noticeId: entry.id },
      throwOnError: true,
    });
  }

  // Resolving a task's item resolves each part the server says it covers.
  await actOnParts(
    entry.parts.filter((part) => part.resolvable),
    (part) => resolvingPart(slug, part, sender),
  );
};

// Shown as resolved at once only when every open part goes with it.
const wholly = (entry: ResolvableEntry): boolean =>
  entry.kind !== 'task' ||
  entry.parts.every((part) => !part.open || part.resolvable);

// Resolving a conversation stops the run of its task, which must not happen late.
const keepable = ({
  slug,
  entry,
}: ResolveInboxEntryInput): NewInboxWrite | null => {
  const parts =
    entry.kind === 'task' ? entry.parts.filter((part) => part.resolvable) : [];

  return parts.some((part) => part.form === null)
    ? null
    : {
        kind: 'resolve',
        slug,
        entry: { kind: entry.kind, id: entry.id },
        seen: seenOf(entry),
        requestIds: parts.map((part) => part.id),
        openIds:
          entry.kind === 'task'
            ? entry.parts.filter((part) => part.open).map((part) => part.id)
            : [],
      };
};

export function useResolveInboxEntry(): UseMutationResult<
  SendResult,
  Error,
  ResolveInboxEntryInput,
  { rollback: () => void }
> {
  const queryClient = useQueryClient();

  return useMutation({
    meta: { optimistic: true },
    mutationFn: (input: ResolveInboxEntryInput) =>
      sentOrKept(queryClient, keepable(input), async (sender) => {
        await resolving(input, sender);
      }),

    onMutate: ({ slug, entry }) => ({
      rollback: wholly(entry)
        ? patchInboxEntry(queryClient, slug, entry, {
            resolved: true,
            unread: false,
            unreadCount: 0,
            section: 'resolved',
            reopenable: true,
            ...(entry.kind === 'task' || entry.kind === 'notice'
              ? { resolvable: false }
              : {}),
          })
        : () => {},
    }),

    onError: (_error, _input, context) => context?.rollback(),

    onSettled: (_resolved, _error, { slug }) =>
      queryClient.invalidateQueries({
        queryKey: inboxKeys.forWorkspace(slug),
      }),
  });
}
