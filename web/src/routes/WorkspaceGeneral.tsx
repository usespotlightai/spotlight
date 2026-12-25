import { useParams } from 'react-router';

import { AvatarSetting } from '@/components/features/settings/AvatarSetting';
import { SettingsPage } from '@/components/features/settings/SettingsPage';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { Skeleton } from '@/components/shared/skeleton/Skeleton';
import { SkeletonLine } from '@/components/shared/skeleton/SkeletonLine';
import { useWorkspaceAvatar } from '@/hooks/api/useAvatar';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { failed } from '@/lib/query';
import { isAdmin } from '@/lib/role';
import { WORKSPACE_URL_PREFIX } from '@/lib/workspace';

export function WorkspaceGeneral() {
  const { slug } = useParams();
  const workspace = useWorkspace(slug);
  const change = useWorkspaceAvatar(slug);
  const shown = workspace.data ?? null;

  if (!nonEmpty(slug)) {
    return null;
  }

  return (
    <SettingsPage
      title={t('pages.workspaceGeneral.general')}
      description={t('pages.workspaceGeneral.workspaceNameAvatarAndAddress')}
    >
      {failed(workspace) ? (
        <SettingsSection>
          <CouldNotLoad
            what={t('pages.workspaceGeneral.theWorkspacesSettings')}
            retrying={workspace.isFetching}
            onRetry={() => void workspace.refetch()}
            className="items-start px-4 py-3"
          />
        </SettingsSection>
      ) : (
        <SettingsSection>
          <SettingsRow label={t('pages.workspaceGeneral.workspaceName')}>
            {shown ? (
              <span className="text-foreground text-sm">{shown.name}</span>
            ) : (
              <span
                role="status"
                aria-label={t('pages.workspaceGeneral.loadingTheWorkspaceName')}
                className="flex"
              >
                <SkeletonLine className="w-24 text-sm" />
              </span>
            )}
          </SettingsRow>

          {shown ? (
            <AvatarSetting
              name={shown.name}
              avatarUrl={shown.avatarUrl}
              editable={isAdmin(shown.role)}
              change={change}
            />
          ) : (
            <SettingsRow label={t('pages.workspaceGeneral.avatar')}>
              <Skeleton className="size-9 rounded-lg" />
            </SettingsRow>
          )}

          <SettingsRow label={t('pages.workspaceGeneral.address')} stack>
            <span className="text-foreground text-sm">
              {WORKSPACE_URL_PREFIX}
              {slug}
            </span>
          </SettingsRow>
        </SettingsSection>
      )}
    </SettingsPage>
  );
}
