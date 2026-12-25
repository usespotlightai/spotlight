import { Archive, ArchiveX } from 'lucide-react';

import { useReopenInboxEntry } from '@/hooks/api/useReopenInboxEntry';
import { useResolveInboxEntry } from '@/hooks/api/useResolveInboxEntry';
import type { MenuAction } from '@/lib/context-menu';
import { t } from '@/lib/i18n';
import { type InboxEntry, reopenable, resolvable } from '@/lib/inbox';

export function useResolveAction(
  slug: string,
  entry: InboxEntry,
): MenuAction | null {
  const resolve = useResolveInboxEntry();
  const reopen = useReopenInboxEntry();

  if (resolvable(entry)) {
    return {
      label: t('common.useResolveAction.resolve'),
      icon: Archive,
      disabled: resolve.isPending || reopen.isPending,
      onSelect: () => resolve.mutate({ slug, entry }),
    };
  }

  if (reopenable(entry)) {
    return {
      label: t('common.useResolveAction.unresolve'),
      icon: ArchiveX,
      disabled: resolve.isPending || reopen.isPending,
      onSelect: () => reopen.mutate({ slug, entry }),
    };
  }

  return null;
}
