import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
  type UseMutationResult,
} from '@tanstack/react-query';

import { usePushKey } from '@/hooks/api/usePushKey';
import { subscribeToPush, unsubscribeFromPush } from '@/lib/api';
import { desktopApp } from '@/lib/desktop';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import {
  type BrowserNotificationState,
  currentPushSubscription,
  keysOf,
  notificationsSupported,
  pushSupported,
  SHOWN_IN_TAB,
  subscribedPush,
} from '@/lib/notifications';

const browserPushKeys = {
  all: ['browser-push'] as const,
};

const permission = (): NotificationPermission =>
  notificationsSupported() ? Notification.permission : 'denied';

type BrowserPush = {
  permission: NotificationPermission;
  endpoint: string | null;
};

function useBrowserPush(): UseQueryResult<BrowserPush> {
  return useQuery({
    queryKey: browserPushKeys.all,
    queryFn: async () => {
      const subscription = await currentPushSubscription();

      return {
        permission: permission(),
        endpoint: subscription?.endpoint ?? null,
      };
    },
  });
}

const stateOf = (
  browser: BrowserPush,
  publicKey: string | null,
): BrowserNotificationState => {
  if (desktopApp()) {
    return 'desktop';
  }

  if (!notificationsSupported()) {
    return 'unsupported';
  }

  if (browser.permission === 'denied') {
    return 'blocked';
  }

  if (browser.permission !== 'granted') {
    return 'off';
  }

  if (nonEmpty(browser.endpoint)) {
    return 'on';
  }

  return nonEmpty(publicKey) && pushSupported() ? 'off' : 'on-while-open';
};

const notificationStateOf = (
  key: UseQueryResult<string | null>,
  browser: UseQueryResult<BrowserPush>,
): BrowserNotificationState | null => {
  if (desktopApp()) {
    return 'desktop';
  }

  if (!browser.data || (key.data === undefined && !key.isError)) {
    return null;
  }

  return stateOf(browser.data, key.data ?? null);
};

export function useShownInTab(): boolean {
  const state = notificationStateOf(usePushKey(), useBrowserPush());

  return state !== null && SHOWN_IN_TAB[state];
}

const subscribedOnServer = async (publicKey: string) => {
  const subscription = await subscribedPush(publicKey);

  try {
    await subscribeToPush({ body: keysOf(subscription), throwOnError: true });
  } catch (error) {
    await subscription.unsubscribe();
    throw error;
  }
};

type BrowserNotificationsResult = {
  key: UseQueryResult<string | null>;
  browser: UseQueryResult<BrowserPush>;
  state: BrowserNotificationState | null;
  turnOn: UseMutationResult<void, Error, void>;
  turnOff: UseMutationResult<void, Error, void>;
};

export function useBrowserNotifications(): BrowserNotificationsResult {
  const queryClient = useQueryClient();
  const key = usePushKey();
  const browser = useBrowserPush();
  const publicKey = key.data ?? null;

  const refreshed = () =>
    queryClient.invalidateQueries({ queryKey: browserPushKeys.all });

  const turnOn = useMutation({
    mutationFn: async () => {
      if ((await Notification.requestPermission()) !== 'granted') {
        return;
      }

      if (nonEmpty(publicKey) && pushSupported() && !desktopApp()) {
        await subscribedOnServer(publicKey);
      }
    },
    onSettled: refreshed,
  });

  const turnOff = useMutation({
    mutationFn: async () => {
      const subscription = await currentPushSubscription();

      if (!subscription) {
        return;
      }

      const { error, response } = await unsubscribeFromPush({
        body: { endpoint: subscription.endpoint },
      });

      if (error !== undefined && response?.status !== 404) {
        throw new Error(t('common.useBrowserNotifications.couldNotTurnOff'));
      }

      await subscription.unsubscribe();
    },
    onSettled: refreshed,
  });

  return {
    key,
    browser,
    state: notificationStateOf(key, browser),
    turnOn,
    turnOff,
  };
}
