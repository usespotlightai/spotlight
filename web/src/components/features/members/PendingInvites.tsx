import type { ReactNode } from 'react';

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
  action?: ReactNode;
};

export function PendingInvites({
  slug,
  invites,
  alone,
  action,
}: PendingInvitesProps) {
  if (!alone && (loading(invites) || invites.data?.length === 0)) {
    return null;
  }

  return (
    <SettingsSection
      title={t('members.pendingInvites.pendingInvites')}
      count={invites.data?.length}
      action={action}
      listLabel={t('members.pendingInvites.pendingInvites')}
    >
      {loading(invites) && (
        <li>
          <LoadingStatus
            label={t('members.pendingInvites.loadingThePendingInvites')}
          >
            <IconRowSkeleton nameWidth="w-40" aboutWidth="w-64" />
          </LoadingStatus>
        </li>
      )}

      {failed(invites) && (
        <li>
          <CouldNotLoad
            what={t('members.pendingInvites.pendingInvites')}
            retrying={invites.isFetching}
            onRetry={() => void invites.refetch()}
            className="px-4 py-6 text-center"
          />
        </li>
      )}

      {invites.data?.length === 0 && (
        <li className="px-4 py-4 text-muted-foreground text-sm">
          {t('members.pendingInvites.noPendingInvites')}
        </li>
      )}

      {invites.data?.map((invite) => (
        <InviteRow key={invite.id} slug={slug} invite={invite} />
      ))}
    </SettingsSection>
  );
}
