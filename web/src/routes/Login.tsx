import { AuthScreen } from '@/components/shell/auth/AuthScreen';
import { SignInToContinue } from '@/components/shell/auth/SignInToContinue';

export function Login() {
  return (
    <AuthScreen className="w-72">
      <h1 className="sr-only">Log in</h1>
      <p className="text-center text-muted-foreground text-sm">
        Welcome back. Log in to continue.
      </p>

      <SignInToContinue callbackURL="/" />
    </AuthScreen>
  );
}
