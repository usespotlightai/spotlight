import { LogIn } from 'lucide-react';
import { useState } from 'react';

import { AddEmailDialog } from '@/components/features/emails/AddEmailDialog';
import { EmailRow } from '@/components/features/emails/EmailRow';
import { SettingsPage } from '@/components/features/settings/SettingsPage';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { RowIcon } from '@/components/shared/RowIcon';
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
        title={t('pages.accountEmails.emails')}
        description={t('pages.accountEmails.spotlightRecognizesYouByYour')}
      >
        {loading(emails) && (
          <LoadingStatus
            label={t('pages.accountEmails.loadingYourEmails')}
            className="contents"
          >
            <SettingsSection title={t('pages.accountEmails.signInEmail')}>
              <IconRowSkeleton nameWidth="w-40" />
            </SettingsSection>
            <SettingsSection title={t('pages.accountEmails.additionalEmails')}>
              <IconRowSkeleton nameWidth="w-48" />
            </SettingsSection>
          </LoadingStatus>
        )}

        {failed(emails) && (
          <SettingsSection>
            <CouldNotLoad
              what={t('pages.accountEmails.yourEmails')}
              retrying={emails.isFetching}
              onRetry={() => void emails.refetch()}
              className="px-4 py-6 text-center"
            />
          </SettingsSection>
        )}

        {emails.data && (
          <>
            <SettingsSection title={t('pages.accountEmails.signInEmail')}>
              <SettingsRow
                label={emails.data.signInEmail}
                leading={<RowIcon icon={LogIn} />}
              />
            </SettingsSection>

            <SettingsSection
              title={t('pages.accountEmails.additionalEmails')}
              count={emails.data.additional.length}
              listLabel={t('pages.accountEmails.additionalEmails')}
              action={
                <Button variant="outline" onClick={() => setAdding(true)}>
                  {t('pages.accountEmails.addEmail')}
                </Button>
              }
            >
              {emails.data.additional.length === 0 ? (
                <li className="px-4 py-4 text-muted-foreground text-sm">
                  {t('pages.accountEmails.noAdditionalEmailAddressesYet')}
                </li>
              ) : (
                emails.data.additional.map((email) => (
                  <EmailRow key={email.id} email={email} />
                ))
              )}
            </SettingsSection>
          </>
        )}
      </SettingsPage>

      <AddEmailDialog open={adding} onOpenChange={setAdding} />
    </>
  );
}
