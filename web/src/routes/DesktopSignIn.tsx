import { useLocation, useSearchParams } from 'react-router';

import { OpenDesktopApp } from '@/components/features/desktop/OpenDesktopApp';
import { AuthScreen } from '@/components/shell/auth/AuthScreen';
import { AuthTitle } from '@/components/shell/auth/AuthTitle';
import { ContinueWithGitHub } from '@/components/shell/auth/ContinueWithGitHub';
import { useSession } from '@/hooks/api/useSession';
import { useSignInOnOpen } from '@/hooks/useSignInOnOpen';
import { t } from '@/lib/i18n';

const WIDTH = 'w-80';

export function DesktopSignIn() {
  const [params] = useSearchParams();
  const location = useLocation();
  const challenge = params.get('challenge');
  const { data: session, isPending } = useSession();
  const guest = !isPending && !session?.user;
  const signIn = useSignInOnOpen(
    `${location.pathname}${location.search}`,
    guest && challenge !== null && !params.has('error'),
  );

  if (isPending) {
    return null;
  }

  if (challenge === null) {
    return (
      <AuthScreen className={WIDTH}>
        <AuthTitle title={t('pages.desktopSignIn.linkDoesntWork')}>
          {t('pages.desktopSignIn.theLinkIsIncompletePlease')}
        </AuthTitle>
      </AuthScreen>
    );
  }

  if (guest) {
    return (
      <AuthScreen className={WIDTH}>
        <AuthTitle title={t('pages.desktopSignIn.openingGitHub')}>
          {t('pages.desktopSignIn.logInToGitHubThe')}
        </AuthTitle>
        <ContinueWithGitHub
          onClick={() => signIn.mutate()}
          disabled={signIn.isPending}
        />
      </AuthScreen>
    );
  }

  return (
    <AuthScreen className={WIDTH}>
      <OpenDesktopApp challenge={challenge} email={session?.user.email ?? ''} />
    </AuthScreen>
  );
}
