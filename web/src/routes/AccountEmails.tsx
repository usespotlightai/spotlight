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
import { failed, loading } from '@/lib/query';

export function AccountEmails() {
  const emails = useMyEmails();
  const [adding, setAdding] = useState(false);

  return (
    <>
      <SettingsPage
        title="Emails"
        description="Spotlight recognizes you by your sign-in email and any additional verified email addresses. This allows Spotlight to identify you across connected services, regardless of which verified address you use."
      >
        {loading(emails) && (
          <LoadingStatus label="Loading your emails" className="contents">
            <SettingsSection title="Sign-in email">
              <IconRowSkeleton nameWidth="w-40" />
            </SettingsSection>
            <SettingsSection title="Additional emails">
              <IconRowSkeleton nameWidth="w-48" />
            </SettingsSection>
          </LoadingStatus>
        )}

        {failed(emails) && (
          <SettingsSection>
            <CouldNotLoad
              what="Your emails"
              retrying={emails.isFetching}
              onRetry={() => void emails.refetch()}
              className="px-4 py-6 text-center"
            />
          </SettingsSection>
        )}

        {emails.data && (
          <>
            <SettingsSection title="Sign-in email">
              <SettingsRow
                label={emails.data.signInEmail}
                leading={<RowIcon icon={LogIn} />}
              />
            </SettingsSection>

            <SettingsSection
              title="Additional emails"
              count={emails.data.additional.length}
              listLabel="Additional emails"
              action={
                <Button variant="outline" onClick={() => setAdding(true)}>
                  Add email
                </Button>
              }
            >
              {emails.data.additional.length === 0 ? (
                <li className="px-4 py-4 text-muted-foreground text-sm">
                  No additional email addresses yet. Add any other email
                  addresses you use across connected services.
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
