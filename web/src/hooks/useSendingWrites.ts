import { useIsRestoring, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { savedInboxWrites } from '@/lib/saved-inbox-writes';
import { savedTaskWrites } from '@/lib/saved-task-writes';

export function useSendingWrites(): void {
  const queryClient = useQueryClient();
  const restoring = useIsRestoring();

  useEffect(() => {
    if (restoring) {
      return;
    }

    const stops = [
      savedTaskWrites(queryClient).start(),
      savedInboxWrites(queryClient).start(),
    ];

    return () => {
      for (const stop of stops) {
        stop();
      }
    };
  }, [queryClient, restoring]);
}
