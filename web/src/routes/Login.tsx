import { AuthScreen } from '@/components/shell/auth/AuthScreen';
import { SignInToContinue } from '@/components/shell/auth/SignInToContinue';
import { t } from '@/lib/i18n';

export function Login() {
  return (
    <AuthScreen className="w-72">
      <h1 className="sr-only">{t('pages.login.logIn')}</h1>
      <p className="text-center text-muted-foreground text-sm">
        {t('pages.login.welcomeBackLogInTo')}
      </p>

      <SignInToContinue callbackURL="/" />
    </AuthScreen>
  );
}
