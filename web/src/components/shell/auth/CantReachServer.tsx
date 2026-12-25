import { AuthScreen } from '@/components/shell/auth/AuthScreen';
import { AuthTitle } from '@/components/shell/auth/AuthTitle';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';

type CantReachServerProps = {
  onRetry: () => void;
};

export function CantReachServer({ onRetry }: CantReachServerProps) {
  return (
    <AuthScreen className="w-full max-w-sm">
      <div role="alert" className="flex flex-col items-center gap-4">
        <AuthTitle
          title={t('shell.cantReachServer.spotlightCantReachItsServer')}
        >
          {t('shell.cantReachServer.retryingAutomaticallyYouWontNeed')}
        </AuthTitle>

        <Button type="button" variant="outline" onClick={onRetry}>
          {t('shell.cantReachServer.tryNow')}
        </Button>
      </div>
    </AuthScreen>
  );
}
