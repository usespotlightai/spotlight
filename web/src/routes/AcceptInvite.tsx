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
  accepted: t('pages.acceptInvite.status.accepted'),
  revoked: t('pages.acceptInvite.status.revoked'),
  expired: t('pages.acceptInvite.status.expired'),
};

export function AcceptInvite() {
  const { token } = useParams();
  const { data: session, isPending: reading } = useSession();
  // Read once it is known who is signed in, because the answer depends on it.
  const preview = useInvite(reading ? undefined : token, session?.user.id);

  if (reading || loading(preview)) {
    return null;
  }

  if (failed(preview)) {
    return (
      <AuthScreen className={WIDTH}>
        <CouldNotLoad
          what={t('pages.acceptInvite.loadErrorSubject')}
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
        <AuthTitle title={t('pages.acceptInvite.invalidTitle')}>
          {t('pages.acceptInvite.invalidDescription')}
        </AuthTitle>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen className={WIDTH}>
      <AuthTitle
        title={t('pages.acceptInvite.title', {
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
      ) : session?.user && invite.viewerIsInvitee !== null ? (
        <AcceptAsSignedIn
          token={token}
          viewerIsInvitee={invite.viewerIsInvitee}
          signedInAs={session.user.email}
        />
      ) : (
        <SignInToContinue callbackURL={`/invites/${token}`} />
      )}
    </AuthScreen>
  );
}
