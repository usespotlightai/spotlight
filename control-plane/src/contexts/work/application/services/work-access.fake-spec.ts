import { partial } from '@shared-kernel/domain/partial.fake-spec';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  SeenTeam,
  WorkAccess,
} from '@work/application/services/work-access.service';
import type { ChatOwnership } from '@work/domain/services/chat-access';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';

export const workAccessSeeing = (
  sees: (teamId: TeamId, viewer: UserId) => boolean,
  over: {
    readonly members?: readonly UserId[];
    readonly admin?: boolean;
    readonly onTeam?: (teamId: TeamId, viewer: UserId) => boolean;
  } = {},
): WorkAccess => {
  const actsOnTeam = (teamId: TeamId, viewer: UserId): boolean =>
    sees(teamId, viewer) && (over.onTeam?.(teamId, viewer) ?? true);

  const seenTeam = async (
    teamId: TeamId,
    viewer: UserId,
  ): Promise<SeenTeam | null> =>
    sees(teamId, viewer)
      ? {
          workspaceId: WorkspaceId.of('ws_1'),
          teamId,
          teamKey: 'platform',
          slug: 'acme',
          origin: 'configuration',
        }
      : null;

  return partial<WorkAccess>({
    seenTeam,
    seesTeam: async (teamId: TeamId, viewer: UserId) =>
      (await seenTeam(teamId, viewer)) !== null,
    standingOn: async (teamId: TeamId, viewer: UserId) =>
      TeamStanding.of({
        seesTeam: sees(teamId, viewer),
        actsOnTeam: actsOnTeam(teamId, viewer),
        memberOfTeam:
          actsOnTeam(teamId, viewer) &&
          (over.members ?? []).some((each) => each.equals(viewer)),
      }),
    seesWorkspace: async () => true,
    seesWorkspaceOfTeam: async () => true,
    memberWorkspaceAt: async () => WorkspaceId.of('ws_1'),
    opensChat: async (
      chat: ChatOwnership & { readonly teamId: TeamId },
      viewer: UserId,
    ) =>
      chat.scope.isShared
        ? (over.members ?? []).some((each) => each.equals(viewer))
        : (chat.startedBy?.equals(viewer) ?? false) &&
          sees(chat.teamId, viewer),
    isAdminOf: async () => over.admin ?? false,
    membersOf: async () => TeamMembers.of(over.members ?? []),
    inboxOf: async () => null,
  });
};
