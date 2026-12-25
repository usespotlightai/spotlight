import { useParams } from 'react-router';

import { AcceptAsSignedIn } from '@/components/features/invites/AcceptAsSignedIn';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { AuthScreen } from '@/components/shell/auth/AuthScreen';
import { AuthTitle } from '@/components/shell/auth/AuthTitle';
import { SignInToContinue } from '@/components/shell/auth/SignInToContinue';
import { useInvite } from '@/hooks/api/useInvite';
import { useSession } from '@/hooks/api/useSession';
import type { InvitePreviewResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { inviterNamed, joiningAs } from '@/lib/members';
import { failed, loading } from '@/lib/query';

const WIDTH = 'w-80';

type EndedStatus = Exclude<InvitePreviewResponseDto['status'], 'pending'>;

const STATUS_TEXT: Record<EndedStatus, string> = {
  accepted: t('pages.acceptInvite.thisInvitationIsAlreadyAccepted'),
  revoked: t('pages.acceptInvite.thisInvitationIsRevoked'),
  expired: t('pages.acceptInvite.thisInvitationHasExpiredPlease'),
  stopped: t('pages.acceptInvite.thisInvitationNoLongerWorks'),
};

export function AcceptInvite() {
  const { token } = useParams();
  const { data: session, isPending: reading } = useSession();
  const preview = useInvite(token);

  if (loading(preview) || reading) {
    return null;
  }

  if (failed(preview)) {
    return (
      <AuthScreen className={WIDTH}>
        <CouldNotLoad
          what={t('pages.acceptInvite.theInvitation')}
          retrying={preview.isFetching}
          onRetry={() => void preview.refetch()}
        />
      </AuthScreen>
    );
  }

  const invite = preview.data;

  if (!invite) {
    return (
      <AuthScreen className={WIDTH}>
        <AuthTitle title={t('pages.acceptInvite.invitationLinkDoesntWork')}>
          {t('pages.acceptInvite.theInvitationMayBeRevoked')}
        </AuthTitle>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen className={WIDTH}>
      <AuthTitle
        title={t('pages.acceptInvite.invitedByInvitedYouToWorkspaceName', {
          invitedBy: inviterNamed(invite.invitedBy),
          workspaceName: invite.workspaceName,
        })}
      >
        {joiningAs(invite.role, invite.teamNames)}
      </AuthTitle>

      {invite.status !== 'pending' ? (
        <p role="alert" className="text-center text-muted-foreground text-sm">
          {STATUS_TEXT[invite.status]}
        </p>
      ) : session?.user ? (
        <AcceptAsSignedIn
          token={token}
          invitedEmail={invite.email}
          signedInAs={session.user.email}
        />
      ) : (
        <SignInToContinue callbackURL={`/invites/${token}`} />
      )}
    </AuthScreen>
  );
}
