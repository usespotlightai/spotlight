import { useNavigate } from 'react-router';

import { Button } from '@/components/ui/button';
import { useAcceptInvite } from '@/hooks/api/useAcceptInvite';
import { t } from '@/lib/i18n';
import { inboxPath } from '@/lib/inbox';
import { sameAddress } from '@/lib/members';

type AcceptAsSignedInProps = {
  token: string | undefined;
  invitedEmail: string;
  signedInAs: string | undefined;
};

export function AcceptAsSignedIn({
  token,
  invitedEmail,
  signedInAs,
}: AcceptAsSignedInProps) {
  const navigate = useNavigate();
  const accept = useAcceptInvite(token);
  const asSomeoneElse =
    signedInAs !== undefined && !sameAddress(signedInAs, invitedEmail);

  return (
    <div className="flex flex-col gap-3">
      {asSomeoneElse ? (
        <p role="alert" className="text-center text-muted-foreground text-sm">
          {t('invites.acceptAsSignedIn.theInvitationIsForInvitedEmail', {
            invitedEmail,
            signedInAs,
          })}
        </p>
      ) : (
        <Button
          size="lg"
          className="self-center"
          disabled={accept.isPending}
          onClick={() =>
            accept.mutate(undefined, {
              onSuccess: (joined) =>
                void navigate(inboxPath(joined.workspaceSlug), {
                  replace: true,
                }),
            })
          }
        >
          {accept.isPending
            ? t('invites.acceptAsSignedIn.joining')
            : t('invites.acceptAsSignedIn.acceptInvitation')}
        </Button>
      )}
    </div>
  );
}
