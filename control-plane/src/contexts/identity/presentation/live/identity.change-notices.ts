import type { TeamMemberJoined } from '@identity/domain/events/team-member-joined.event';
import type { WorkspaceCreated } from '@identity/domain/events/workspace-created.event';
import type { WorkspaceMemberJoined } from '@identity/domain/events/workspace-member-joined.event';
import type { WorkspaceMemberLeft } from '@identity/domain/events/workspace-member-left.event';
import type { WorkspaceMemberRoleChanged } from '@identity/domain/events/workspace-member-role-changed.event';
import type { WorkspaceMemberSuspended } from '@identity/domain/events/workspace-member-suspended.event';
import type { WorkspaceMemberUnsuspended } from '@identity/domain/events/workspace-member-unsuspended.event';
import {
  type ChangeNoticeMapper,
  changedFor,
  noticing,
} from '@platform/live/change-notices';

type MemberEvent =
  | WorkspaceMemberJoined
  | WorkspaceMemberLeft
  | WorkspaceMemberRoleChanged
  | WorkspaceMemberSuspended
  | WorkspaceMemberUnsuspended;

const MEMBER_KINDS = [
  'workspace.member-joined',
  'workspace.member-left',
  'workspace.member-role-changed',
  'workspace.member-suspended',
  'workspace.member-unsuspended',
];

export const IDENTITY_CHANGE_NOTICES: readonly ChangeNoticeMapper[] = [
  noticing<WorkspaceCreated>(
    'identity.workspace-created',
    ['workspace.created'],
    (event) =>
      changedFor(event.owner.value, 'workspaces', {
        workspaceId: event.workspaceId.value,
      }),
  ),
  noticing<MemberEvent>(
    'identity.member-access-changed',
    MEMBER_KINDS,
    (event) =>
      changedFor(event.userId.value, 'workspaces', {
        workspaceId: event.workspaceId.value,
      }),
  ),
  noticing<TeamMemberJoined>(
    'identity.team-member-joined',
    ['team.member-joined'],
    (event) =>
      changedFor(event.userId.value, 'workspaces', {
        teamId: event.teamId.value,
      }),
  ),
];
