import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { Artifact } from '@work/domain/aggregates/artifact.aggregate';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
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

  // Whether its agent can use it in a chat: everybody who reads the chat can open the artifact. Where people from
  // outside the team can read along, that is only what was published there.
  usableIn(
    { audience, chatId }: Pick<Artifact, 'audience' | 'chatId'>,
    { id, startedBy, scope }: Pick<Chat, 'id' | 'startedBy' | 'scope'>,
  ): boolean {
    if (!scope.staysInTeam) {
      return chatId.equals(id);
    }

    return (
      audience.person === null ||
      (!scope.isShared && startedBy?.equals(audience.person) === true)
    );
  },
};
