import { useState } from 'react';
import { Navigate, useParams, useSearchParams } from 'react-router';

import {
  type AccessQuestion,
  EndAccessDialog,
} from '@/components/features/members/EndAccessDialog';
import { InviteDialog } from '@/components/features/members/InviteDialog';
import { MembersFilterMenu } from '@/components/features/members/MembersFilterMenu';
import { MembersList } from '@/components/features/members/MembersList';
import { PendingInvites } from '@/components/features/members/PendingInvites';
import { SuspendedMembers } from '@/components/features/members/SuspendedMembers';
import { SettingsPage } from '@/components/features/settings/SettingsPage';
import { SettingsSection } from '@/components/features/settings/SettingsSection';
import { CouldNotLoad } from '@/components/shared/CouldNotLoad';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/hooks/api/useWorkspace';
import { useWorkspaceInvites } from '@/hooks/api/useWorkspaceInvites';
import { useWorkspaceMembers } from '@/hooks/api/useWorkspaceMembers';
import { t } from '@/lib/i18n';
import { showOf, showsInvites } from '@/lib/members';
import { nonEmpty } from '@/lib/non-empty';
import { failed } from '@/lib/query';
import { isAdmin } from '@/lib/role';
import { workspacePath } from '@/lib/workspace';

const TITLE = t('pages.workspaceMembers.members');

const DESCRIPTION = t('pages.workspaceMembers.everyoneInThisWorkspaceTheir');

export function WorkspaceMembers() {
  const { slug } = useParams();
  const [params] = useSearchParams();
  const found = useWorkspace(slug);
  const workspace = found.data;
  const admin = workspace ? isAdmin(workspace.role) : false;
  const members = useWorkspaceMembers(admin ? slug : undefined);
  const invites = useWorkspaceInvites(admin ? slug : undefined);
  const [inviting, setInviting] = useState(false);
  const [question, setQuestion] = useState<AccessQuestion | null>(null);
  const show = showOf(params);

  if (!nonEmpty(slug)) {
    return null;
  }

  if (workspace && !admin) {
    return <Navigate to={workspacePath(slug)} replace />;
  }

  if (failed(found)) {
    return (
      <SettingsPage title={TITLE} description={DESCRIPTION}>
        <SettingsSection>
          <CouldNotLoad
            what={t('pages.workspaceMembers.theWorkspacesMembers')}
            retrying={found.isFetching}
            onRetry={() => void found.refetch()}
            className="items-start px-4 py-3"
          />
        </SettingsSection>
      </SettingsPage>
    );
  }

  const actions = (
    <span className="flex items-center gap-2">
      <MembersFilterMenu />
      <Button
        variant="outline"
        onClick={() => setInviting(true)}
        disabled={!admin}
      >
        {t('pages.workspaceMembers.invitePeople')}
      </Button>
    </span>
  );

  return (
    <>
      <SettingsPage title={TITLE} description={DESCRIPTION}>
        {show !== 'invited' && (
          <MembersList
            slug={slug}
            members={members}
            show={show}
            action={actions}
            onEndAccess={setQuestion}
          />
        )}

        {show === null && (
          <SuspendedMembers
            slug={slug}
            members={members}
            onEndAccess={setQuestion}
          />
        )}

        {showsInvites(show) && (
          <PendingInvites
            slug={slug}
            invites={invites}
            alone={show === 'invited'}
            action={show === 'invited' ? actions : undefined}
          />
        )}
      </SettingsPage>

      <EndAccessDialog
        slug={slug}
        workspaceId={workspace?.id}
        question={question}
        onClose={() => setQuestion(null)}
      />

      <InviteDialog
        open={inviting}
        onOpenChange={setInviting}
        slug={slug}
        teams={workspace?.teams ?? []}
      />
    </>
  );
}
