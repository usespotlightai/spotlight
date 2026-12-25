import { Link, useSearchParams } from 'react-router';

import { DecideDevice } from '@/components/features/devices/DecideDevice';
import { EnterUserCode } from '@/components/features/devices/EnterUserCode';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { AuthScreen } from '@/components/shell/auth/AuthScreen';
import { AuthTitle } from '@/components/shell/auth/AuthTitle';
import { SignInToContinue } from '@/components/shell/auth/SignInToContinue';
import { useDeviceCode } from '@/hooks/api/useDeviceCode';
import { useSession } from '@/hooks/api/useSession';
import { LOGIN_COMMAND } from '@/lib/cli-command';
import { DEVICE_PATH, devicePath, TOO_MANY_ATTEMPTS } from '@/lib/device';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';

const WIDTH = 'w-80';

const TITLE = t('pages.authorizeDevice.logInToTheSpotlight');

export function AuthorizeDevice() {
  const [params] = useSearchParams();
  const userCode = params.get('user_code');
  const { data: session, isPending: reading } = useSession();
  const signedIn = Boolean(session?.user);
  const device = useDeviceCode(userCode, signedIn);

  if (reading || (signedIn && nonEmpty(userCode) && loading(device))) {
    return null;
  }

  if (!nonEmpty(userCode)) {
    return (
      <AuthScreen className={WIDTH}>
        <AuthTitle title={TITLE}>
          {t('pages.authorizeDevice.enterTheCodeThatSpotlight', {
            command: LOGIN_COMMAND,
          })}
        </AuthTitle>
        <EnterUserCode />
      </AuthScreen>
    );
  }

  if (!signedIn) {
    return (
      <AuthScreen className={WIDTH}>
        <AuthTitle title={TITLE}>
          {t('pages.authorizeDevice.logInToApproveThe')}
        </AuthTitle>
        <SignInToContinue callbackURL={devicePath(userCode)} />
      </AuthScreen>
    );
  }

  if (failed(device) && device.error?.message === TOO_MANY_ATTEMPTS) {
    return (
      <AuthScreen className={WIDTH}>
        <AuthTitle title={t('pages.authorizeDevice.tooManyAttempts')}>
          {TOO_MANY_ATTEMPTS}
        </AuthTitle>
      </AuthScreen>
    );
  }

  if (failed(device)) {
    return (
      <AuthScreen className={WIDTH}>
        <CouldNotLoad
          what={t('pages.authorizeDevice.theCode')}
          retrying={device.isFetching}
          onRetry={() => void device.refetch()}
        />
      </AuthScreen>
    );
  }

  if (device.data === null) {
    return (
      <AuthScreen className={WIDTH}>
        <AuthTitle title={t('pages.authorizeDevice.codeDoesntWork')}>
          {t('pages.authorizeDevice.theCodeMayHaveExpired', {
            command: LOGIN_COMMAND,
          })}
        </AuthTitle>
        <Link
          to={DEVICE_PATH}
          className="self-center text-muted-foreground text-sm outline-none transition-opacity hover:opacity-70"
        >
          {t('pages.authorizeDevice.enterAnotherCode')}
        </Link>
      </AuthScreen>
    );
  }

  if (device.data === 'approved') {
    return (
      <AuthScreen className={WIDTH}>
        <AuthTitle title={t('pages.authorizeDevice.spotlightCLIIsLoggedIn')}>
          {t('pages.authorizeDevice.youCanCloseThisTab')}
        </AuthTitle>
      </AuthScreen>
    );
  }

  if (device.data === 'denied') {
    return (
      <AuthScreen className={WIDTH}>
        <AuthTitle title={t('pages.authorizeDevice.loginDenied')}>
          {t('pages.authorizeDevice.theSpotlightCLIIsNot')}
        </AuthTitle>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen className={WIDTH}>
      <AuthTitle title={t('pages.authorizeDevice.approveTheSpotlightCLI')}>
        {t('pages.authorizeDevice.theCLIActsAsEmail', {
          email: session?.user.email ?? '',
        })}
      </AuthTitle>
      <DecideDevice userCode={userCode} />
    </AuthScreen>
  );
}
