import { EmailActions } from '@/components/features/emails/EmailActions';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { statusOfEmail, type UserEmail } from '@/lib/emails';

type EmailRowProps = {
  email: UserEmail;
};

export function EmailRow({ email }: EmailRowProps) {
  return (
    <li data-slot="email-row">
      <SettingsRow label={email.email} actions={<EmailActions email={email} />}>
        <span className="text-muted-foreground text-sm">
          {statusOfEmail[email.status]}
        </span>
      </SettingsRow>
    </li>
  );
}
