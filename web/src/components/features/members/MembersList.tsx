import type { AccessQuestion } from '@/components/features/members/EndAccessDialog';
import { MemberRow } from '@/components/features/members/MemberRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { TeamMemberRowSkeleton } from '@/components/features/settings/TeamMemberRowSkeleton';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { LoadingStatus } from '@/components/shared/skeleton/LoadingStatus';
import type { useWorkspaceMembers } from '@/hooks/api/useWorkspaceMembers';
import { t } from '@/lib/i18n';
import { MEMBER_SHOWS, type MemberShow, visibleMembers } from '@/lib/members';
import { failed, loading } from '@/lib/query';

type MembersListProps = {
  slug: string;
  members: ReturnType<typeof useWorkspaceMembers>;
  onEndAccess: (question: AccessQuestion) => void;
  show: MemberShow | null;
};

const NO_MATCH: Record<Exclude<MemberShow, 'invited'>, string> = {
  owner: t('members.membersList.noMatch.owner'),
  admin: t('members.membersList.noMatch.admin'),
  member: t('members.membersList.noMatch.member'),
};

export function MembersList({
  slug,
  members,
  show,
  onEndAccess,
}: MembersListProps) {
  const shown = visibleMembers(members.data ?? [], show);
  const named = MEMBER_SHOWS.find((each) => each.value === show)?.label;

  return (
    <SettingsSection title={named} listLabel={t('members.membersList.title')}>
      {loading(members) && (
        <li>
          <LoadingStatus label={t('members.membersList.loading')}>
            <TeamMemberRowSkeleton />
            <TeamMemberRowSkeleton />
            <TeamMemberRowSkeleton />
          </LoadingStatus>
        </li>
      )}

      {failed(members) && (
        <li>
          <CouldNotLoad
            what={t('members.membersList.loadErrorSubject')}
            retrying={members.isFetching}
            onRetry={() => void members.refetch()}
            className="px-4 py-6 text-center"
          />
        </li>
      )}

      {members.data && shown?.length === 0 && (
        <li className="px-4 py-4 text-muted-foreground text-sm">
          {show !== null && show !== 'invited'
            ? NO_MATCH[show]
            : t('members.membersList.empty')}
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
