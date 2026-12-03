import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useNavigate } from 'react-router';

import { inboxKeys } from '@/hooks/api/useInbox';
import { useShownInTab } from '@/hooks/useBrowserNotifications';
import { desktopApp } from '@/lib/desktop';
import {
  type InboxNotification,
  notificationsSupported,
} from '@/lib/notifications';

export function useInboxNotifier(): (notification: InboxNotification) => void {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const shown = useShownInTab();

  return useCallback(
    (notification: InboxNotification) => {
      void queryClient.invalidateQueries({ queryKey: inboxKeys.all });

      if (
        !shown ||
        !notificationsSupported() ||
        Notification.permission !== 'granted'
      ) {
        return;
      }

      const popup = new Notification(notification.title, {
        body: notification.body ?? undefined,
        tag: notification.id,
      });

      popup.onclick = () => {
        desktopApp()?.show();
        window.focus();
        void navigate(notification.path);
        popup.close();
      };
    },
    [queryClient, navigate, shown],
  );
}
