import { useSearchParams } from 'react-router';

import { AuthScreen } from '@/components/shell/auth/AuthScreen';
import { AuthTitle } from '@/components/shell/auth/AuthTitle';
import { SignInToContinue } from '@/components/shell/auth/SignInToContinue';
import { pageInApp } from '@/lib/desktop-sign-in';

export function DesktopSignInFailed() {
  const [params] = useSearchParams();

  return (
    <AuthScreen className="w-80">
      <AuthTitle title="Login didn’t finish">
        The login code expired, or the browser logged in to another Spotlight.
        Please log in again.
      </AuthTitle>
      <SignInToContinue callbackURL={pageInApp(params.get('next'))} />
    </AuthScreen>
  );
}
