import { ContinueWithGitHub } from '@/components/shell/auth/ContinueWithGitHub';
import { useSignIn } from '@/hooks/api/useSignIn';

type SignInToContinueProps = {
  callbackURL: string;
};

export function SignInToContinue({ callbackURL }: SignInToContinueProps) {
  const signIn = useSignIn(callbackURL);

  return (
    <div className="flex flex-col gap-3">
      <ContinueWithGitHub
        onClick={() => signIn.mutate()}
        disabled={signIn.isPending}
      />
      {signIn.data === 'browser' && (
        <p className="text-center text-muted-foreground text-sm">
          Finish logging in in your browser. The app then opens again.
        </p>
      )}
    </div>
  );
}
