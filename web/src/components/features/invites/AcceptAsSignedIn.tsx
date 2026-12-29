import { useNavigate } from 'react-router';

import { Button } from '@/components/ui/button';
import { useAcceptInvite } from '@/hooks/api/useAcceptInvite';
import { t } from '@/lib/i18n';
import { inboxPath } from '@/lib/inbox';

type AcceptAsSignedInProps = {
  token: string | undefined;
  viewerIsInvitee: boolean;
  signedInAs: string;
};

export function AcceptAsSignedIn({
  token,
  viewerIsInvitee,
  signedInAs,
}: AcceptAsSignedInProps) {
  const navigate = useNavigate();
  const accept = useAcceptInvite(token);

  return (
    <div className="flex flex-col gap-3">
      {!viewerIsInvitee ? (
        <p role="alert" className="text-center text-muted-foreground text-sm">
          {t('invites.acceptAsSignedIn.wrongAccount', {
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
            ? t('invites.acceptAsSignedIn.pending')
            : t('invites.acceptAsSignedIn.accept')}
        </Button>
      )}
    </div>
  );
}
