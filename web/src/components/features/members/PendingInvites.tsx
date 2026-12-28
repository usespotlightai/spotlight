import { InviteRow } from '@/components/features/members/InviteRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { IconRowSkeleton } from '@/components/shared/skeleton/IconRowSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import type { useWorkspaceInvites } from '@/hooks/api/useWorkspaceInvites';
import { t } from '@/lib/i18n';
import { failed, loading } from '@/lib/query';

type PendingInvitesProps = {
  slug: string;
  invites: ReturnType<typeof useWorkspaceInvites>;
  alone: boolean;
};

export function PendingInvites({ slug, invites, alone }: PendingInvitesProps) {
  if (!alone && (loading(invites) || invites.data?.length === 0)) {
    return null;
  }

  return (
    <SettingsSection
      title={t('members.pendingInvites.title')}
      listLabel={t('members.pendingInvites.title')}
    >
      {loading(invites) && (
        <li>
          <LoadingStatus label={t('members.pendingInvites.loading')}>
            <IconRowSkeleton icon={false} nameWidth="w-40" />
          </LoadingStatus>
        </li>
      )}

      {failed(invites) && (
        <li>
          <CouldNotLoad
            what={t('members.pendingInvites.loadErrorSubject')}
            retrying={invites.isFetching}
            onRetry={() => void invites.refetch()}
            className="px-4 py-6 text-center"
          />
        </li>
      )}

      {invites.data?.length === 0 && (
        <li className="px-4 py-4 text-muted-foreground text-sm">
          {t('members.pendingInvites.empty')}
        </li>
      )}

      {invites.data?.map((invite) => (
        <InviteRow key={invite.id} slug={slug} invite={invite} />
      ))}
    </SettingsSection>
  );
}
