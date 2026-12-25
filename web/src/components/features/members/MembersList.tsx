import type { ReactNode } from 'react';

import type { AccessQuestion } from '@/components/features/members/EndAccessDialog';
import { MemberRow } from '@/components/features/members/MemberRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { IconRowSkeleton } from '@/components/shared/skeleton/IconRowSkeleton';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import type { useWorkspaceMembers } from '@/hooks/api/useWorkspaceMembers';
import { MEMBER_SHOWS, type MemberShow, visibleMembers } from '@/lib/members';
import { failed, loading } from '@/lib/query';

type MembersListProps = {
  slug: string;
  members: ReturnType<typeof useWorkspaceMembers>;
  onEndAccess: (question: AccessQuestion) => void;
  show: MemberShow | null;
  action?: ReactNode;
};

export function MembersList({
  slug,
  members,
  show,
  action,
  onEndAccess,
}: MembersListProps) {
  const shown = visibleMembers(members.data ?? [], show);
  const named = MEMBER_SHOWS.find((each) => each.value === show)?.label;

  return (
    <SettingsSection
      title={named ?? 'Members'}
      count={members.data ? shown?.length : undefined}
      action={action}
      listLabel="Members"
    >
      {loading(members) && (
        <li>
          <LoadingStatus label="Loading the members">
            <IconRowSkeleton nameWidth="w-28" aboutWidth="w-56" />
            <IconRowSkeleton nameWidth="w-24" aboutWidth="w-48" />
            <IconRowSkeleton nameWidth="w-32" aboutWidth="w-52" />
          </LoadingStatus>
        </li>
      )}

      {failed(members) && (
        <li>
          <CouldNotLoad
            what="Members"
            retrying={members.isFetching}
            onRetry={() => void members.refetch()}
            className="px-4 py-6 text-center"
          />
        </li>
      )}

      {members.data && shown?.length === 0 && (
        <li className="px-4 py-4 text-muted-foreground text-sm">
          {show !== null && named
            ? `No ${named.toLowerCase()} match. Please clear the filter to see everyone.`
            : 'No members yet.'}
        </li>
      )}

      {shown?.map((member) => (
        <MemberRow
          key={member.id}
          slug={slug}
          member={member}
          onEndAccess={onEndAccess}
        />
      ))}
    </SettingsSection>
  );
}
