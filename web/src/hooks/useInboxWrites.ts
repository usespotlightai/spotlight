import { useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

import type { InboxWrite } from '@/lib/inbox-writes';
import { savedInboxWrites } from '@/lib/saved-inbox-writes';

export function useInboxWrites(): readonly InboxWrite[] {
  const { watch, unconfirmed } = savedInboxWrites(useQueryClient());

  return useSyncExternalStore(watch, unconfirmed);
}
