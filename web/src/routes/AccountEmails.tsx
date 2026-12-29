import { useState } from 'react';

import { AddEmailDialog } from '@/components/features/emails/AddEmailDialog';
import { EmailRow } from '@/components/features/emails/EmailRow';
import { SettingsPage } from '@/components/features/settings/SettingsPage';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { IconRowSkeleton } from '@/components/shared/skeleton/IconRowSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { Button } from '@/components/ui/button';
import { useMyEmails } from '@/hooks/api/useMyEmails';
import { t } from '@/lib/i18n';
import { failed, loading } from '@/lib/query';

export function AccountEmails() {
  const emails = useMyEmails();
  const [adding, setAdding] = useState(false);

  return (
    <>
      <SettingsPage
        title={t('pages.accountEmails.title')}
        action={
          emails.data && (
            <Button variant="outline" onClick={() => setAdding(true)}>
              {t('pages.accountEmails.addEmail')}
            </Button>
          )
        }
      >
        {loading(emails) && (
          <SettingsSection>
            <LoadingStatus label={t('pages.accountEmails.loading')}>
              <IconRowSkeleton icon={false} nameWidth="w-40" />
              <IconRowSkeleton icon={false} nameWidth="w-48" />
            </LoadingStatus>
          </SettingsSection>
        )}

        {failed(emails) && (
          <SettingsSection>
            <CouldNotLoad
              what={t('pages.accountEmails.loadErrorSubject')}
              retrying={emails.isFetching}
              onRetry={() => void emails.refetch()}
              className="px-4 py-6 text-center"
            />
          </SettingsSection>
        )}

        {emails.data && (
          <SettingsSection listLabel={t('pages.accountEmails.title')}>
            <li>
              <SettingsRow label={emails.data.signInEmail}>
                <span className="text-muted-foreground text-sm">
                  {t('pages.accountEmails.signInEmail')}
                </span>
              </SettingsRow>
            </li>

            {emails.data.additional.length === 0 ? (
              <li className="px-4 py-4 text-muted-foreground text-sm">
                {t('pages.accountEmails.empty')}
              </li>
            ) : (
              emails.data.additional.map((email) => (
                <EmailRow key={email.id} email={email} />
              ))
            )}
          </SettingsSection>
        )}
      </SettingsPage>

      <AddEmailDialog open={adding} onOpenChange={setAdding} />
    </>
  );
}
