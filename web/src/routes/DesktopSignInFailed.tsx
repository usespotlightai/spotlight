import { useSearchParams } from 'react-router';

import { AuthScreen } from '@/components/shell/auth/AuthScreen';
import { AuthTitle } from '@/components/shell/auth/AuthTitle';
import { SignInToContinue } from '@/components/shell/auth/SignInToContinue';
import { pageInApp } from '@/lib/desktop-sign-in';
import { t } from '@/lib/i18n';

export function DesktopSignInFailed() {
  const [params] = useSearchParams();

  return (
    <AuthScreen className="w-80">
      <AuthTitle title={t('pages.desktopSignInFailed.loginDidntFinish')}>
        {t('pages.desktopSignInFailed.theLoginCodeExpiredOr')}
      </AuthTitle>
      <SignInToContinue callbackURL={pageInApp(params.get('next'))} />
    </AuthScreen>
  );
}
