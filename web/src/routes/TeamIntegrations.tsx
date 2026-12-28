import { useParams } from 'react-router';

import { GitHubRow } from '@/components/features/integrations/GitHubRow';
import { IntegrationRow } from '@/components/features/integrations/IntegrationRow';
import { SettingsEmpty } from '@/components/features/settings/SettingsEmpty';
import { SettingsPage } from '@/components/features/settings/SettingsPage';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { IconRowSkeleton } from '@/components/shared/skeleton/IconRowSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import { TerraformResourceLink } from '@/components/shared/TerraformResourceLink';
import { Translated } from '@/components/shared/Translated';
import { useConfiguration } from '@/hooks/api/useConfiguration';
import { useGitHub } from '@/hooks/api/useGitHub';
import { useIntegrationConnections } from '@/hooks/api/useIntegrationConnections';
import { useMembers } from '@/hooks/api/useMembers';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { useClearedParam } from '@/hooks/useClearedParam';
import { t } from '@/lib/i18n';
import { actsAsEachPerson, joinedOf } from '@/lib/integration';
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
  const people = connections.data?.people ?? null;
  const members = useMembers(people ? teamId : undefined);

  useClearedParam('connected');

  if (!nonEmpty(slug) || !nonEmpty(teamId)) {
    return null;
  }

  const admin = workspace ? isAdmin(workspace.role) : false;
  const unread = [github, configuration, connections].filter((query) =>
    failed(query),
  );
  const mine = new Map(
    (connections.data?.mine ?? []).map((each) => [each.integration, each]),
  );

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
      ) : loading(github) || loading(configuration) || loading(connections) ? (
        <SettingsSection>
          <LoadingStatus label={t('pages.teamIntegrations.loading')}>
            <IconRowSkeleton nameWidth="w-20" aboutWidth="w-44" />
            <IconRowSkeleton nameWidth="w-16" aboutWidth="w-36" />
            <IconRowSkeleton nameWidth="w-24" aboutWidth="w-40" />
          </LoadingStatus>
        </SettingsSection>
      ) : (
        <>
          <SettingsSection listLabel={t('pages.teamIntegrations.title')}>
            {github.data && (
              <GitHubRow
                slug={slug}
                teamId={teamId}
                installUrl={github.data.installUrl}
                connected={github.data.connected}
              />
            )}

            {(configuration.data?.integrations ?? []).map((each) => (
              <IntegrationRow
                key={each.integration}
                integration={each}
                teamId={teamId}
                admin={admin}
                mine={mine.get(each.integration) ?? null}
                joined={
                  people && members.data && actsAsEachPerson(each)
                    ? joinedOf(each.integration, people, members.data)
                    : null
                }
              />
            ))}
          </SettingsSection>
          {configuration.data?.integrations.length === 0 && (
            <SettingsEmpty>
              <Translated
                message="pages.teamIntegrations.empty"
                parts={{
                  resource: <TerraformResourceLink resource="integration" />,
                }}
              />
            </SettingsEmpty>
          )}
        </>
      )}
    </SettingsPage>
  );
}
