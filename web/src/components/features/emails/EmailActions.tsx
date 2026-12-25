import { Send, Trash2 } from 'lucide-react';

import { RowActions } from '@/components/shared/RowActions';
import { useRemoveMyEmail } from '@/hooks/api/useRemoveMyEmail';
import { useResendMyEmailVerification } from '@/hooks/api/useResendMyEmailVerification';
import type { UserEmail } from '@/lib/emails';
import { t } from '@/lib/i18n';
import { toast } from '@/lib/toast';

type EmailActionsProps = {
  email: UserEmail;
};

export function EmailActions({ email }: EmailActionsProps) {
  const resend = useResendMyEmailVerification();
  const remove = useRemoveMyEmail();

  return (
    <RowActions
      label={t('emails.emailActions.actionsForEmail', { email: email.email })}
      disabled={resend.isPending || remove.isPending}
      actions={[
        ...(email.status === 'verified'
          ? []
          : [
              {
                label: t('emails.emailActions.resendVerificationLink'),
                icon: Send,
                onSelect: () => {
                  remove.reset();
                  resend.mutate(email.id, {
                    onSuccess: () =>
                      toast.add({
                        type: 'success',
                        title: t('emails.emailActions.verificationLinkSent'),
                      }),
                  });
                },
              },
            ]),
        {
          label: t('emails.emailActions.removeEmail'),
          icon: Trash2,
          onSelect: () => {
            resend.reset();
            remove.mutate(email.id);
          },
        },
      ]}
    />
  );
}
