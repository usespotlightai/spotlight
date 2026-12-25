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
        <AuthTitle title={t('shell.cantReachServer.title')}>
          {t('shell.cantReachServer.description')}
        </AuthTitle>

        <Button type="button" variant="outline" onClick={onRetry}>
          {t('shell.cantReachServer.retry')}
        </Button>
      </div>
    </AuthScreen>
  );
}
