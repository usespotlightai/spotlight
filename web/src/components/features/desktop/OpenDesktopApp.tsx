import { AuthTitle } from '@/components/shell/auth/AuthTitle';
import { Button } from '@/components/ui/button';
import { useOpenDesktopApp } from '@/hooks/useOpenDesktopApp';
import { openInDesktop } from '@/lib/desktop';
import { t } from '@/lib/i18n';

type OpenDesktopAppProps = {
  challenge: string;
  email: string;
};

export function OpenDesktopApp({ challenge, email }: OpenDesktopAppProps) {
  const { link, failed } = useOpenDesktopApp(challenge);

  if (failed) {
    return (
      <AuthTitle title={t('desktop.openDesktopApp.loginDidntFinish')}>
        {t('desktop.openDesktopApp.pleaseLogInFromThe')}
      </AuthTitle>
    );
  }

  if (link === null) {
    return (
      <AuthTitle title={t('desktop.openDesktopApp.openingTheSpotlightApp')}>
        {t('desktop.openDesktopApp.loggedInAsEmail', { email })}
      </AuthTitle>
    );
  }

  return (
    <>
      <AuthTitle title={t('desktop.openDesktopApp.openedTheSpotlightApp')}>
        {t('desktop.openDesktopApp.loggedInAsEmailYou', { email })}
      </AuthTitle>
      <Button
        variant="outline"
        size="lg"
        className="self-center"
        onClick={() => openInDesktop(link)}
      >
        {t('desktop.openDesktopApp.openTheAppAgain')}
      </Button>
    </>
  );
}
