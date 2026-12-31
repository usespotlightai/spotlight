import { useParams } from 'react-router';

import { AvatarSetting } from '@/components/features/settings/AvatarSetting';
import { LineAgents } from '@/components/features/settings/LineAgents';
import { SettingsPage } from '@/components/features/settings/SettingsPage';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { TeamMembers } from '@/components/features/settings/TeamMembers';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { useTeamAvatar } from '@/hooks/api/useAvatar';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed } from '@/lib/query';
import { isAdmin } from '@/lib/role';

export function TeamGeneral() {
  const { slug, teamId } = useParams();
  const workspace = useWorkspace(slug);
  const change = useTeamAvatar(slug, teamId);

  const team = workspace.data?.teams.find(
    (candidate) => candidate.id === teamId,
  );

  if (!nonEmpty(teamId) || (workspace.data !== undefined && !team)) {
    return null;
  }

  return (
    <SettingsPage title={t('pages.teamGeneral.title')}>
      {failed(workspace) ? (
        <SettingsSection>
          <CouldNotLoad
            what={t('pages.teamGeneral.loadErrorSubject')}
            retrying={workspace.isFetching}
            onRetry={() => void workspace.refetch()}
            className="items-start px-4 py-3"
          />
        </SettingsSection>
      ) : (
        <SettingsSection>
          <SettingsRow label={t('pages.teamGeneral.teamName')}>
            {team ? (
              <span className="text-foreground text-sm">{team.name}</span>
            ) : (
              <span
                role="status"
                aria-label={t('pages.teamGeneral.loadingTeamName')}
                className="flex"
              >
                <SkeletonLine className="w-24 text-sm" />
              </span>
            )}
          </SettingsRow>

          {team && workspace.data && (
            <AvatarSetting
              name={team.name}
              avatarUrl={team.avatarUrl ?? null}
              editable={isAdmin(workspace.data.role)}
              change={change}
            />
          )}
        </SettingsSection>
      )}

      <LineAgents
        slug={slug}
        teamId={teamId}
        admin={workspace.data ? isAdmin(workspace.data.role) : false}
      />

      <TeamMembers
        slug={slug}
        teamId={teamId}
        admin={workspace.data ? isAdmin(workspace.data.role) : false}
        teams={workspace.data?.teams ?? []}
      />
    </SettingsPage>
  );
}
