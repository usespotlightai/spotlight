import { useParams } from 'react-router';

import { BuiltInIntegrationRows } from '@/components/features/integrations/BuiltInIntegrationRows';
import { GitHubRow } from '@/components/features/integrations/GitHubRow';
import { IntegrationRows } from '@/components/features/integrations/IntegrationRows';
import { SlackRow } from '@/components/features/integrations/SlackRow';
import { SettingsPage } from '@/components/features/settings/SettingsPage';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { IconRowSkeleton } from '@/components/shared/skeleton/IconRowSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { useBuiltInIntegrations } from '@/hooks/api/useBuiltInIntegrations';
import { useConfiguration } from '@/hooks/api/useConfiguration';
import { useGitHub } from '@/hooks/api/useGitHub';
import { useIntegrationConnections } from '@/hooks/api/useIntegrationConnections';
import { useSlackConnection } from '@/hooks/api/useSlackConnection';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { useClearedParam } from '@/hooks/useClearedParam';
import { useSlackReturn } from '@/hooks/useSlackReturn';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed, loading } from '@/lib/query';
import { isAdmin } from '@/lib/role';

export function TeamIntegrations() {
  const { slug, teamId } = useParams();
  const { data: workspace } = useWorkspace(slug);
  const github = useGitHub(slug);
  // Connecting an account leaves the app and comes back. The saved answers would say that it is still not connected.
  const configuration = useConfiguration(teamId, { refetchOnMount: 'always' });
  const connections = useIntegrationConnections(teamId);
  const slack = useSlackConnection(slug);
  const builtIn = useBuiltInIntegrations(teamId);

  useClearedParam('connected');
  useSlackReturn();

  if (!nonEmpty(slug) || !nonEmpty(teamId)) {
    return null;
  }

  const admin = workspace ? isAdmin(workspace.role) : false;
  const reads = [github, configuration, connections, slack, builtIn];
  const unread = reads.filter((query) => failed(query));
  const integrations = configuration.data?.integrations ?? [];

  return (
    <SettingsPage
      title={t('pages.teamIntegrations.title')}
      description={t('pages.teamIntegrations.description')}
    >
      {unread.length > 0 ? (
        <SettingsSection>
          <CouldNotLoad
            what={t('pages.teamIntegrations.loadErrorSubject')}
            retrying={unread.some((query) => query.isFetching)}
            onRetry={() => {
              for (const query of unread) {
                void query.refetch();
              }
            }}
            className="items-start px-4 py-3"
          />
        </SettingsSection>
      ) : reads.some((query) => loading(query)) ? (
        <SettingsSection>
          <LoadingStatus label={t('pages.teamIntegrations.loading')}>
            <IconRowSkeleton nameWidth="w-20" aboutWidth="w-44" />
            <IconRowSkeleton nameWidth="w-16" aboutWidth="w-36" />
            <IconRowSkeleton nameWidth="w-24" aboutWidth="w-40" />
          </LoadingStatus>
        </SettingsSection>
      ) : (
        <SettingsSection listLabel={t('pages.teamIntegrations.title')}>
          {github.data && (
            <GitHubRow
              slug={slug}
              teamId={teamId}
              installUrl={github.data.installUrl}
              connected={github.data.connected}
            />
          )}

          {slack.data && (
            <SlackRow
              slug={slug}
              teamId={teamId}
              slack={slack.data}
              admin={admin}
              ownApp={integrations.some((each) => each.integration === 'slack')}
            />
          )}

          {connections.data && (
            <IntegrationRows
              integrations={integrations}
              teamId={teamId}
              admin={admin}
              connections={connections.data}
            />
          )}

          {admin && (
            <BuiltInIntegrationRows
              teamId={teamId}
              integrations={builtIn.data ?? []}
            />
          )}
        </SettingsSection>
      )}
    </SettingsPage>
  );
}
