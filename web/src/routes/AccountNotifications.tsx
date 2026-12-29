import { useState } from 'react';

import { SettingsPage } from '@/components/features/settings/SettingsPage';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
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
  string | null
> = {
  unsupported: t('pages.accountNotifications.browserState.unsupported'),
  blocked: t('pages.accountNotifications.browserState.blocked'),
  off: null,
  'on-while-open': t('pages.accountNotifications.browserState.onWhileOpen'),
  on: t('pages.accountNotifications.browserState.on'),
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
    <SettingsPage title={t('pages.accountNotifications.title')}>
      <SettingsSection
        title={
          desktopApp()
            ? t('pages.accountNotifications.thisApp')
            : t('pages.accountNotifications.thisBrowser')
        }
      >
        {state === 'desktop' ? (
          <SettingsRow label={t('pages.accountNotifications.newInboxItems')}>
            <Button
              variant="outline"
              onClick={() => desktopApp()?.openNotificationSettings?.()}
            >
              {t('pages.accountNotifications.openMacosSettings')}
            </Button>
          </SettingsRow>
        ) : notifications.key.isError ? (
          <CouldNotLoad
            what={t('pages.accountNotifications.loadErrorSubject')}
            retrying={notifications.key.isFetching}
            onRetry={() => void notifications.key.refetch()}
            className="px-4 py-6 text-center"
          />
        ) : state === null ? (
          <LoadingStatus label={t('pages.accountNotifications.loading')}>
            <IconRowSkeleton icon={false} nameWidth="w-32" />
          </LoadingStatus>
        ) : (
          <SettingsRow
            label={t('pages.accountNotifications.newInboxItems')}
            htmlFor="browser-notifications"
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
        )}

        {!desktopApp() && (
          <SettingsRow
            label={t('pages.accountNotifications.openInDesktopLabel')}
            htmlFor="opens-in-desktop"
            description={t(
              'pages.accountNotifications.openInDesktopDescription',
            )}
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
        )}
      </SettingsSection>
    </SettingsPage>
  );
}
