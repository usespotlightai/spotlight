import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type {
  TeamJoinDates,
  TeamJoinDatesPort,
} from '@identity/application/ports/team-join-dates.port';
import type {
  TeamAccessOfPerson,
  WorkspaceAccessPort,
  WorkspaceTeamAccess,
} from '@identity/application/ports/workspace-access.port';
import type {
  TeamOriginName,
  WorkspaceReaderPort,
} from '@identity/application/ports/workspace-reader.port';
import { PersonPrincipal } from '@shared-kernel/domain/value-objects/principal.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { InboxScope } from '@work/application/ports/inbox-reader.port';
import {
  ChatAccess,
  type ChatOwnership,
} from '@work/domain/services/chat-access';
import type { ConversationViewer } from '@work/domain/services/conversation-audience';
import { TeamActors } from '@work/domain/value-objects/team-actors.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';

export interface SeenTeam {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly teamKey: string;
  readonly slug: string;
  readonly origin: TeamOriginName;
}

const teamActorsIn = (
  access: WorkspaceTeamAccess,
): ReadonlyMap<string, TeamActors> =>
  new Map(
    access.teams.map((each) => [each.teamId.value, TeamActors.of(each.actors)]),
  );

const inboxScopeOf = (
  access: WorkspaceTeamAccess,
  viewer: UserId,
  joinDates: TeamJoinDates,
  teamActors = teamActorsIn(access),
): InboxScope => ({
  workspaceId: access.workspaceId.value,
  viewer,
  teamsSeen: new Set(
    access.teams.filter((each) => each.sees).map((each) => each.teamId.value),
  ),
  teamsActedOn: new Set(
    access.teams.filter((each) => each.actsOn).map((each) => each.teamId.value),
  ),
  teamsJoined: new Map(
    access.teams
      .filter((each) => each.joined)
      .map(({ teamId }) => [
        teamId.value,
        // Joined between the two reads: all that came before is older.
        joinDates.get(teamId.value) ?? new Date(),
      ]),
  ),
  teamActors,
  isAdmin: access.isAdmin,
});

export class WorkAccess {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly workspaces: WorkspaceReaderPort,
    private readonly teams: TeamDirectoryPort,
    private readonly joined: TeamJoinDatesPort,
  ) {}

  seenTeam(teamId: TeamId, viewer: UserId): Promise<SeenTeam | null> {
    return this.workspaces.findTeamForViewer(teamId, viewer);
  }

  async seesTeam(teamId: TeamId, viewer: UserId): Promise<boolean> {
    return (await this.seenTeam(teamId, viewer)) !== null;
  }

  async standingOn(teamId: TeamId, viewer: UserId): Promise<TeamStanding> {
    return this.standingBy(
      await this.access.accessOnTeam(teamId, PersonPrincipal.of(viewer)),
      teamId,
      viewer,
    );
  }

  async viewerOn(teamId: TeamId, viewer: UserId): Promise<ConversationViewer> {
    const access = await this.access.accessAmongActors(
      teamId,
      PersonPrincipal.of(viewer),
    );

    return {
      person: viewer,
      team: await this.standingBy(access, teamId, viewer),
      actors: TeamActors.of(access.actors),
    };
  }

  private async standingBy(
    { actsOn, joined }: TeamAccessOfPerson,
    teamId: TeamId,
    viewer: UserId,
  ): Promise<TeamStanding> {
    return TeamStanding.of({
      actsOnTeam: actsOn,
      memberOfTeam: joined,
      seesTeam: actsOn || (await this.seesTeam(teamId, viewer)),
    });
  }

  seesWorkspace(workspaceId: WorkspaceId, viewer: UserId): Promise<boolean> {
    return this.access.mayView(viewer, workspaceId);
  }

  async seesWorkspaceOfTeam(teamId: TeamId, viewer: UserId): Promise<boolean> {
    const team = await this.teams.find(teamId);

    return team !== null && this.seesWorkspace(team.workspaceId, viewer);
  }

  async memberWorkspaceAt(
    slug: string,
    viewer: UserId,
  ): Promise<WorkspaceId | null> {
    return (await this.access.inWorkspace(slug, viewer))?.workspaceId ?? null;
  }

  async opensChat(
    chat: ChatOwnership & { readonly teamId: TeamId },
    viewer: UserId,
  ): Promise<boolean> {
    return ChatAccess.opensTo(
      chat,
      viewer,
      await this.standingOn(chat.teamId, viewer),
    );
  }

  async isAdminOf(workspaceId: WorkspaceId, viewer: UserId): Promise<boolean> {
    const permissions = await this.access.permissionsIn(
      workspaceId,
      PersonPrincipal.of(viewer),
    );

    return permissions?.isAdmin ?? false;
  }

  async membersOf(teamId: TeamId): Promise<TeamMembers | null> {
    const team = await this.teams.find(teamId);

    return team ? TeamMembers.of(team.members) : null;
  }

  async inboxesIn(workspaceId: WorkspaceId): Promise<InboxScope[]> {
    const members = await this.access.teamAccessOfMembers(workspaceId);
    // The same people act on a team, whoever looks.
    const teamActors =
      members.length > 0
        ? teamActorsIn(members[0])
        : new Map<string, TeamActors>();

    const joinDates = await this.joined.ofAll(workspaceId);

    return members.map((each) =>
      inboxScopeOf(
        each,
        each.viewer,
        joinDates.get(each.viewer.value) ?? new Map<string, Date>(),
        teamActors,
      ),
    );
  }

  async inboxOfMember(
    workspaceId: WorkspaceId,
    viewer: UserId,
  ): Promise<InboxScope | null> {
    const access = await this.access.teamAccessOfMember(workspaceId, viewer);

    return access
      ? inboxScopeOf(
          access,
          viewer,
          await this.joined.of(access.workspaceId, viewer),
        )
      : null;
  }

  async inboxOf(slug: string, viewer: UserId): Promise<InboxScope | null> {
    const access = await this.access.teamAccessIn(slug, viewer);

    return access
      ? inboxScopeOf(
          access,
          viewer,
          await this.joined.of(access.workspaceId, viewer),
        )
      : null;
  }
}
