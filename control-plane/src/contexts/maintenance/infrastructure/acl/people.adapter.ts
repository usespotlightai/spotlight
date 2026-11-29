import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type {
  PeoplePort,
  TeamViewer,
} from '@maintenance/application/ports/people.port';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class People implements PeoplePort {
  constructor(private readonly access: WorkspaceAccessPort) {}

  async viewerOf(teamId: TeamId, userId: UserId): Promise<TeamViewer | null> {
    const seen = await this.access.inWorkspaceOfTeam(teamId, userId);

    return seen ? { workspaceId: seen.workspaceId, by: seen.viewer } : null;
  }
}
