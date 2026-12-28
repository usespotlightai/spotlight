import { InviteActions } from '@/components/features/members/InviteActions';
import { SettingsRow } from '@/components/features/settings/SettingsRow';
import {
  inviteNote,
  inviteProblem,
  shownRole,
  type WorkspaceInvite,
} from '@/lib/members';

type InviteRowProps = {
  slug: string;
  invite: WorkspaceInvite;
};

export function InviteRow({ slug, invite }: InviteRowProps) {
  return (
    <li data-slot="invite-row">
      <SettingsRow
        label={invite.email}
        tooltip={inviteNote(invite)}
        description={inviteProblem(invite)}
        actions={<InviteActions slug={slug} invite={invite} />}
      >
        <span className="text-muted-foreground text-sm">
          {shownRole(invite.role)}
        </span>
      </SettingsRow>
    </li>
  );
}
