import { useParams } from 'react-router';

import { AcceptAsSignedIn } from '@/components/features/invites/AcceptAsSignedIn';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { AuthScreen } from '@/components/shell/auth/AuthScreen';
import { AuthTitle } from '@/components/shell/auth/AuthTitle';
import { SignInToContinue } from '@/components/shell/auth/SignInToContinue';
import { useInvite } from '@/hooks/api/useInvite';
import { useSession } from '@/hooks/api/useSession';
import type { InvitePreviewResponseDto } from '@/lib/api';
import { inviterNamed, joiningAs } from '@/lib/members';
import { failed, loading } from '@/lib/query';

const WIDTH = 'w-80';

type EndedStatus = Exclude<InvitePreviewResponseDto['status'], 'pending'>;

const STATUS_TEXT: Record<EndedStatus, string> = {
  accepted: 'This invitation is already accepted.',
  revoked: 'This invitation is revoked.',
  expired: 'This invitation has expired. Please request a new one.',
  stopped:
    'This invitation no longer works. Ask an admin of the workspace to send a new one.',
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
          what="The invitation"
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
        <AuthTitle title="Invitation link doesn’t work">
          The invitation may be revoked, or the link may be incomplete. Please
          request a new one.
        </AuthTitle>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen className={WIDTH}>
      <AuthTitle
        title={`${inviterNamed(invite.invitedBy)} invited you to ${invite.workspaceName}`}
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
