import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ArtifactAudience } from '@work/domain/value-objects/artifact-audience.vo';
import type { TeamStanding } from '@work/domain/value-objects/team-standing.vo';

// Who can open an artifact can also delete it: its person while it is private, any member of the team after that.
export const ArtifactAccess = {
  opensTo(
    audience: ArtifactAudience,
    viewer: UserId,
    standing: TeamStanding,
  ): boolean {
    return audience.person === null
      ? standing.readsTeamChats
      : audience.person.equals(viewer) && standing.seesTasks;
  },
};
