import { ArrowLeft } from 'lucide-react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';

import { useConnectGitHub } from '@/hooks/api/useConnectGitHub';
import { whenceFrom } from '@/lib/github';
import { t } from '@/lib/i18n';
import { failed } from '@/lib/query';
import { teamSettingsPath } from '@/lib/settings';

export function GitHubInstalled() {
  const [params] = useSearchParams();
  const navigate = useNavigate();

  const installationId = params.get('installation_id');
  const whence = whenceFrom(params.get('state'));
  const requested = params.get('setup_action') === 'request';

  const connect = useConnectGitHub(
    whence?.slug,
    requested ? null : installationId,
  );

  if (!whence) {
    return <Navigate to="/" replace />;
  }

  const back =
    whence.from ?? teamSettingsPath(whence.slug, whence.teamId, 'integrations');

  if (connect.isSuccess) {
    return <Navigate to={back} replace />;
  }

  return (
    <main className="flex min-h-svh items-center justify-center px-4">
      <div className="flex w-96 flex-col gap-3 text-center">
        {requested ? (
          <>
            <h1 className="font-medium text-foreground text-lg">
              {t('pages.gitHubInstalled.approvalRequested')}
            </h1>
            <p className="text-muted-foreground text-sm leading-6">
              {t('pages.gitHubInstalled.aGitHubOrganisationOwnerMust')}
            </p>
          </>
        ) : failed(connect) ? (
          <>
            <h1 className="font-medium text-foreground text-lg">
              {t('pages.gitHubInstalled.sorryTheGitHubAppCouldnt')}
            </h1>
            <p className="text-muted-foreground text-sm leading-6">
              {t('pages.gitHubInstalled.pleaseTryAgainInA')}
            </p>
          </>
        ) : (
          <p className="text-muted-foreground text-sm">
            {t('pages.gitHubInstalled.connectingTheAppToYour')}
          </p>
        )}

        {(requested || failed(connect)) && (
          <button
            type="button"
            onClick={() => void navigate(back, { replace: true })}
            className="flex items-center gap-1.5 self-center rounded-md px-1.5 py-0.5 text-foreground text-sm outline-none transition-colors hover:bg-border/50 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            {t('pages.gitHubInstalled.backToTheTeamsIntegrations')}
          </button>
        )}
      </div>
    </main>
  );
}
