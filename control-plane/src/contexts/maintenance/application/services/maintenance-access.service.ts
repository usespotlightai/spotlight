import type {
  PeoplePort,
  TeamViewer,
} from '@maintenance/application/ports/people.port';
import { NotOnTeamError } from '@maintenance/domain/exceptions/not-on-team.error';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class MaintenanceAccess {
  constructor(private readonly people: PeoplePort) {}

  async forTeam(teamId: TeamId, viewerId: UserId): Promise<TeamViewer> {
    const viewer = await this.people.viewerOf(teamId, viewerId);

    if (!viewer) {
      throw new NotOnTeamError(teamId.value);
    }

    return viewer;
  }

  mayFile(teamId: TeamId, viewerId: UserId): Promise<boolean> {
    return this.people.maySpend(teamId, viewerId);
  }
}
