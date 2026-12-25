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
import { t } from '@/lib/i18n';
import type { BrowserNotificationState } from '@/lib/notifications';

const DESCRIPTIONS: Record<
  Exclude<BrowserNotificationState, 'desktop'>,
  string
> = {
  unsupported: t(
    'pages.accountNotifications.thisBrowserCannotShowNotifications',
  ),
  blocked: t('pages.accountNotifications.theBrowserBlocksNotificationsFrom'),
  off: t('pages.accountNotifications.off'),
  'on-while-open': t('pages.accountNotifications.onThisBrowserShowsNew'),
  on: t('pages.accountNotifications.onThisBrowserShowsNewItems'),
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
      title={t('pages.accountNotifications.notifications')}
      description={t('pages.accountNotifications.spotlightTellsYouWhenA')}
    >
      {state !== 'desktop' && notifications.key.isError && (
        <SettingsSection>
          <CouldNotLoad
            what={t('pages.accountNotifications.yourNotificationSettings')}
            retrying={notifications.key.isFetching}
            onRetry={() => void notifications.key.refetch()}
            className="px-4 py-6 text-center"
          />
        </SettingsSection>
      )}

      {!desktopApp() && (
        <SettingsSection title={t('pages.accountNotifications.links')}>
          <SettingsRow
            label={t('pages.accountNotifications.openLinksInTheDesktop')}
            htmlFor="opens-in-desktop"
            leading={<RowIcon icon={AppWindow} />}
            description={t('pages.accountNotifications.aSpotlightLinkOpenedIn')}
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
        <SettingsSection
          title={
            desktopApp()
              ? t('pages.accountNotifications.thisApp')
              : t('pages.accountNotifications.thisBrowser')
          }
        >
          <LoadingStatus
            label={t(
              'pages.accountNotifications.loadingYourNotificationSettings',
            )}
          >
            <IconRowSkeleton nameWidth="w-32" aboutWidth="w-64" />
          </LoadingStatus>
        </SettingsSection>
      )}

      {state === 'desktop' && (
        <SettingsSection title={t('pages.accountNotifications.thisApp')}>
          <SettingsRow
            label={t('pages.accountNotifications.newInboxItems')}
            leading={<RowIcon icon={Bell} />}
          >
            <Button
              variant="outline"
              onClick={() => desktopApp()?.openNotificationSettings?.()}
            >
              {t('pages.accountNotifications.openMacOSSettings')}
            </Button>
          </SettingsRow>
        </SettingsSection>
      )}

      {state !== null && state !== 'desktop' && !notifications.key.isError && (
        <SettingsSection title={t('pages.accountNotifications.thisBrowser')}>
          <SettingsRow
            label={t('pages.accountNotifications.newInboxItems')}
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
