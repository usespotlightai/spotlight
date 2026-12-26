import { useParams } from 'react-router';

import { AuthScreen } from '@/components/shell/auth/AuthScreen';
import { AuthTitle } from '@/components/shell/auth/AuthTitle';
import { SignInToContinue } from '@/components/shell/auth/SignInToContinue';
import { ButtonLink } from '@/components/ui/button-link';
import { useSession } from '@/hooks/api/useSession';
import { useVerifyOnSignIn } from '@/hooks/useVerifyOnSignIn';
import { verifyEmailPath } from '@/lib/emails';
import { messageOf } from '@/lib/error';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

const WIDTH = 'w-80';

function OpenSpotlight() {
  return (
    <ButtonLink to="/" size="lg" className="self-center">
      {t('pages.verifyEmail.openSpotlight')}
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
        <AuthTitle title={t('pages.verifyEmail.signInTitle')}>
          {t('pages.verifyEmail.signInDescription')}
        </AuthTitle>
        <SignInToContinue callbackURL={verifyEmailPath(token)} />
      </AuthScreen>
    );
  }

  if (verify.isError) {
    return (
      <AuthScreen className={WIDTH}>
        <AuthTitle title={t('pages.verifyEmail.errorTitle')}>
          <span role="alert">
            {messageOf(verify.error, t('pages.verifyEmail.errorDescription'))}
          </span>
        </AuthTitle>
        <OpenSpotlight />
      </AuthScreen>
    );
  }

  if (!verify.data) {
    return (
      <AuthScreen className={WIDTH}>
        <AuthTitle title={t('pages.verifyEmail.pendingTitle')}>
          <span role="status">{t('pages.verifyEmail.pendingDescription')}</span>
        </AuthTitle>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen className={WIDTH}>
      <AuthTitle title={t('pages.verifyEmail.successTitle')}>
        {t('pages.verifyEmail.successDescription', {
          email: verify.data.email,
        })}
      </AuthTitle>
      <OpenSpotlight />
    </AuthScreen>
  );
}
