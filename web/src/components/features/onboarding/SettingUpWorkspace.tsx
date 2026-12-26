import { LoaderCircle } from 'lucide-react';

import { AuthScreen } from '@/components/shell/auth/AuthScreen';
import { AuthTitle } from '@/components/shell/auth/AuthTitle';
import { t } from '@/lib/i18n';

export function SettingUpWorkspace() {
  return (
    <AuthScreen className="w-80 items-center">
      <LoaderCircle
        aria-hidden
        className="size-5 animate-spin text-muted-foreground"
      />
      <div role="status">
        <AuthTitle title={t('onboarding.settingUpWorkspace.title')} large>
          {t('onboarding.settingUpWorkspace.description')}
        </AuthTitle>
      </div>
    </AuthScreen>
  );
}
