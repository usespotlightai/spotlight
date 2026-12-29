import { useState } from 'react';
import { useNavigate } from 'react-router';

import type { AccessQuestion } from '@/components/features/members/EndAccessDialog';
import { MemberActions } from '@/components/features/members/MemberActions';
import { MemberConfirmDialog } from '@/components/features/members/MemberConfirmDialog';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import { PersonAvatar } from '@/components/shared/avatar/PersonAvatar';
import { useChangeMemberRole } from '@/hooks/api/useChangeMemberRole';
import { useLeaveWorkspace } from '@/hooks/api/useLeaveWorkspace';
import { useUnsuspendMember } from '@/hooks/api/useUnsuspendMember';
import {
  memberNote,
  shownRole,
  type MemberChange,
  type WorkspaceMember,
} from '@/lib/members';
import { isAdmin, type Role } from '@/lib/role';
import { cn } from '@/lib/utils';

const stopsBeingAdmin = (member: WorkspaceMember, role: Role): boolean =>
  isAdmin(member.role) && !isAdmin(role);

type MemberRowProps = {
  slug: string;
  member: WorkspaceMember;
  onEndAccess: (question: AccessQuestion) => void;
};

export function MemberRow({ slug, member, onEndAccess }: MemberRowProps) {
  const navigate = useNavigate();
  const changeRole = useChangeMemberRole(slug);
  const unsuspend = useUnsuspendMember(slug);
  const leave = useLeaveWorkspace(slug);
  const [asking, setAsking] = useState<MemberChange | null>(null);
  const suspended = member.suspendedAt !== null;
  const asked = { unsuspend, leave, 'lower-own-role': changeRole };
  const confirming = asked[asking ?? 'unsuspend'];

  const ask = (change: MemberChange) => {
    asked[change].reset();
    setAsking(change);
  };

  const confirm = () => {
    const done = { onSuccess: () => setAsking(null) };

    if (asking === 'unsuspend') {
      unsuspend.mutate(member.id, done);
    } else if (asking === 'leave') {
      leave.mutate(undefined, { onSuccess: () => void navigate('/') });
    } else if (asking === 'lower-own-role') {
      changeRole.mutate({ userId: member.id, role: 'member' }, done);
    }
  };

  return (
    <li data-slot="member-row" className={cn(suspended && 'opacity-60')}>
      <SettingsRow
        label={member.name}
        leading={
          <span aria-hidden className="flex">
            <PersonAvatar person={member} />
          </span>
        }
        tooltip={memberNote(member)}
        actions={
          <MemberActions
            name={member.name}
            role={member.role}
            assignableRoles={member.assignableRoles}
            mayBeSuspended={member.mayBeSuspended}
            mayBeUnsuspended={member.mayBeUnsuspended}
            mayLeave={member.mayLeave}
            disabled={changeRole.isPending}
            onChangeRole={(role) => {
              if (stopsBeingAdmin(member, role) && member.mayLeave) {
                // They are no longer an admin then, so could revoke nothing afterwards.
                ask('lower-own-role');
              } else if (stopsBeingAdmin(member, role)) {
                onEndAccess({ member, change: 'make-member' });
              } else {
                changeRole.mutate({ userId: member.id, role });
              }
            }}
            onSuspend={() => onEndAccess({ member, change: 'suspend' })}
            onAsk={ask}
          />
        }
      >
        <span className="text-muted-foreground text-sm">
          {shownRole(
            changeRole.isPending ? changeRole.variables.role : member.role,
          )}
        </span>
      </SettingsRow>

      <MemberConfirmDialog
        change={asking}
        name={member.name}
        role={member.role}
        pending={confirming.isPending || confirming.isSuccess}
        error={confirming.isError ? confirming.error.message : null}
        onConfirm={confirm}
        onClose={() => setAsking(null)}
      />
    </li>
  );
}
