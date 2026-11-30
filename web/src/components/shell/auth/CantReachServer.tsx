import { AuthScreen } from '@/components/shell/auth/AuthScreen';
import { AuthTitle } from '@/components/shell/auth/AuthTitle';
import { Button } from '@/components/ui/button';

type CantReachServerProps = {
  onRetry: () => void;
};

// Shown instead of the sign-in page while the session can't be read because
// the server is down: signing in could not work, and the session is likely
// still good (QA R5-37).
export function CantReachServer({ onRetry }: CantReachServerProps) {
  return (
    <AuthScreen className="w-full max-w-sm">
      <div role="alert" className="flex flex-col items-center gap-4">
        <AuthTitle title="Spotlight can’t reach its server">
          Retrying automatically. You won’t need to sign in again once it’s
          back.
        </AuthTitle>

        <Button type="button" variant="outline" onClick={onRetry}>
          Try now
        </Button>
      </div>
    </AuthScreen>
  );
}
