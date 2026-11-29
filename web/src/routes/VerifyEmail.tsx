import { useParams } from 'react-router';

import { AuthScreen } from '@/components/shell/auth/AuthScreen';
import { AuthTitle } from '@/components/shell/auth/AuthTitle';
import { SignInToContinue } from '@/components/shell/auth/SignInToContinue';
import { ButtonLink } from '@/components/ui/button-link';
import { useSession } from '@/hooks/api/useSession';
import { useVerifyOnSignIn } from '@/hooks/useVerifyOnSignIn';
import { verifyEmailPath } from '@/lib/emails';
import { messageOf } from '@/lib/error';
import { nonEmpty } from '@/lib/non-empty';

const WIDTH = 'w-80';

function OpenSpotlight() {
  return (
    <ButtonLink to="/" size="lg" className="self-center">
      Open Spotlight
    </ButtonLink>
  );
}

export function VerifyEmail() {
  const { token } = useParams();
  const { data: session, isPending: reading } = useSession();
  const signedIn = Boolean(session?.user);
  const verify = useVerifyOnSignIn(token, signedIn);

  if (reading || !nonEmpty(token)) {
    return null;
  }

  if (!signedIn) {
    return (
      <AuthScreen className={WIDTH}>
        <AuthTitle title="Verify your email">
          Please sign in to Spotlight to verify this email.
        </AuthTitle>
        <SignInToContinue callbackURL={verifyEmailPath(token)} />
      </AuthScreen>
    );
  }

  if (verify.isError) {
    return (
      <AuthScreen className={WIDTH}>
        <AuthTitle title="Email not verified">
          <span role="alert">
            {messageOf(verify.error, 'Sorry, the email couldn’t be verified.')}
          </span>
        </AuthTitle>
        <OpenSpotlight />
      </AuthScreen>
    );
  }

  if (!verify.data) {
    return (
      <AuthScreen className={WIDTH}>
        <AuthTitle title="Verifying your email…">
          <span role="status">This takes a moment.</span>
        </AuthTitle>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen className={WIDTH}>
      <AuthTitle title="Email verified">
        Spotlight can now recognize you by {verify.data.email}.
      </AuthTitle>
      <OpenSpotlight />
    </AuthScreen>
  );
}
