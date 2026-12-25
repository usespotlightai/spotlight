import type { AccessQuestion } from '@/components/features/members/EndAccessDialog';
import { MemberRow } from '@/components/features/members/MemberRow';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import type { useWorkspaceMembers } from '@/hooks/api/useWorkspaceMembers';
import { t } from '@/lib/i18n';
import { suspendedMembers } from '@/lib/members';

type SuspendedMembersProps = {
  slug: string;
  members: ReturnType<typeof useWorkspaceMembers>;
  onEndAccess: (question: AccessQuestion) => void;
};

export function SuspendedMembers({
  slug,
  members,
  onEndAccess,
}: SuspendedMembersProps) {
  const suspended = suspendedMembers(members.data ?? []);

  if (suspended.length === 0) {
    return null;
  }

  return (
    <SettingsSection
      title={t('members.suspendedMembers.suspended')}
      count={suspended.length}
      listLabel={t('members.suspendedMembers.suspended')}
    >
      {suspended.map((member) => (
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
