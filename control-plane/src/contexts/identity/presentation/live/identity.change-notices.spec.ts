import { TeamMemberJoined } from '@identity/domain/events/team-member-joined.event';
import { WorkspaceMemberJoined } from '@identity/domain/events/workspace-member-joined.event';
import { WorkspaceMemberLeft } from '@identity/domain/events/workspace-member-left.event';
import { WorkspaceMemberRoleChanged } from '@identity/domain/events/workspace-member-role-changed.event';
import { WorkspaceMemberSuspended } from '@identity/domain/events/workspace-member-suspended.event';
import { WorkspaceMemberUnsuspended } from '@identity/domain/events/workspace-member-unsuspended.event';
import { WorkspaceRole } from '@identity/domain/value-objects/workspace-role.vo';
import { IDENTITY_CHANGE_NOTICES } from '@identity/presentation/live/identity.change-notices';
import { ChangeNotices } from '@platform/live/change-notices';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

describe('Identity change notices', () => {
  it('tells only the person who joined a workspace, so their stream can watch it', () => {
    const notices = new ChangeNotices();
    notices.register(IDENTITY_CHANGE_NOTICES);

    expect(
      notices.of(
        [
          new WorkspaceMemberJoined(
            WorkspaceId.of('ws_2'),
            UserId.of('user_1'),
            WorkspaceRole.of('member'),
          ),
        ],
        (name, error) => {
          throw new Error(`${name} failed: ${String(error)}`);
        },
      ),
    ).toEqual([
      {
        channel: 'person:user_1',
        topic: 'workspaces',
        ids: { workspaceId: 'ws_2' },
      },
    ]);
  });

  it('tells a person when what they may see or do changes', () => {
    const notices = new ChangeNotices();
    notices.register(IDENTITY_CHANGE_NOTICES);
    const workspace = WorkspaceId.of('ws_2');
    const person = UserId.of('user_1');
    const admin = UserId.of('user_2');
    const at = new Date('2026-12-23T09:00:00.000Z');
    const failed = (name: string, error: unknown) => {
      throw new Error(`${name} failed: ${String(error)}`);
    };

    for (const event of [
      new WorkspaceMemberLeft(workspace, person, at),
      new WorkspaceMemberSuspended(workspace, person, admin, at),
      new WorkspaceMemberUnsuspended(workspace, person, admin, at),
      new WorkspaceMemberRoleChanged(
        workspace,
        person,
        WorkspaceRole.of('member'),
        WorkspaceRole.of('admin'),
        admin,
      ),
    ]) {
      expect(notices.of([event], failed)).toEqual([
        {
          channel: 'person:user_1',
          topic: 'workspaces',
          ids: { workspaceId: 'ws_2' },
        },
      ]);
    }

    expect(
      notices.of([new TeamMemberJoined(TeamId.of('team_1'), person)], failed),
    ).toEqual([
      {
        channel: 'person:user_1',
        topic: 'workspaces',
        ids: { teamId: 'team_1' },
      },
    ]);
  });
});
