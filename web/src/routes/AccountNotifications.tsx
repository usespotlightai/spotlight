import { AppWindow, Bell } from 'lucide-react';
import { useState } from 'react';

import { SettingsPage } from '@/components/features/settings/SettingsPage';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { RowIcon } from '@/components/shared/RowIcon';
import { IconRowSkeleton } from '@/components/shared/skeleton/IconRowSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useBrowserNotifications } from '@/hooks/useBrowserNotifications';
import { desktopApp, opensInDesktop, storeOpensInDesktop } from '@/lib/desktop';
import type { BrowserNotificationState } from '@/lib/notifications';

const DESCRIPTIONS: Record<
  Exclude<BrowserNotificationState, 'desktop'>,
  string
> = {
  unsupported: 'This browser cannot show notifications.',
  blocked:
    'The browser blocks notifications from Spotlight. To turn them on, allow notifications for this site in the browser settings.',
  off: 'Off.',
  'on-while-open':
    'On. This browser shows new items while Spotlight is open. To turn them off, block notifications for this site in the browser settings.',
  on: 'On. This browser shows new items, also when Spotlight is closed.',
};

const FIXED: ReadonlySet<BrowserNotificationState> = new Set([
  'unsupported',
  'blocked',
  'on-while-open',
]);

const ON: ReadonlySet<BrowserNotificationState> = new Set([
  'on',
  'on-while-open',
]);

export function AccountNotifications() {
  const notifications = useBrowserNotifications();
  const [opensDesktop, setOpensDesktop] = useState(opensInDesktop);
  const { state, turnOn, turnOff } = notifications;
  const changing = turnOn.isPending || turnOff.isPending;

  return (
    <SettingsPage
      title="Notifications"
      description="Spotlight tells you when a new item comes into your inbox. Each browser has its own setting."
    >
      {state !== 'desktop' && notifications.key.isError && (
        <SettingsSection>
          <CouldNotLoad
            what="Your notification settings"
            retrying={notifications.key.isFetching}
            onRetry={() => void notifications.key.refetch()}
            className="px-4 py-6 text-center"
          />
        </SettingsSection>
      )}

      {!desktopApp() && (
        <SettingsSection title="Links">
          <SettingsRow
            label="Open links in the desktop app"
            htmlFor="opens-in-desktop"
            leading={<RowIcon icon={AppWindow} />}
            description="A Spotlight link opened in this browser goes to the Spotlight desktop app. The browser asks once before it opens the app."
          >
            <Switch
              id="opens-in-desktop"
              checked={opensDesktop}
              onCheckedChange={(checked) => {
                storeOpensInDesktop(checked);
                setOpensDesktop(checked);
              }}
            />
          </SettingsRow>
        </SettingsSection>
      )}

      {state === null && !notifications.key.isError && (
        <SettingsSection title={desktopApp() ? 'This app' : 'This browser'}>
          <LoadingStatus label="Loading your notification settings">
            <IconRowSkeleton nameWidth="w-32" aboutWidth="w-64" />
          </LoadingStatus>
        </SettingsSection>
      )}

      {state === 'desktop' && (
        <SettingsSection title="This app">
          <SettingsRow
            label="New inbox items"
            leading={<RowIcon icon={Bell} />}
          >
            <Button
              variant="outline"
              onClick={() => desktopApp()?.openNotificationSettings?.()}
            >
              Open macOS Settings
            </Button>
          </SettingsRow>
        </SettingsSection>
      )}

      {state !== null && state !== 'desktop' && !notifications.key.isError && (
        <SettingsSection title="This browser">
          <SettingsRow
            label="New inbox items"
            htmlFor="browser-notifications"
            leading={<RowIcon icon={Bell} />}
            description={DESCRIPTIONS[state]}
          >
            <Switch
              id="browser-notifications"
              checked={ON.has(state)}
              disabled={changing || FIXED.has(state)}
              onCheckedChange={(checked) =>
                checked ? turnOn.mutate() : turnOff.mutate()
              }
            />
          </SettingsRow>
        </SettingsSection>
      )}
    </SettingsPage>
  );
}
