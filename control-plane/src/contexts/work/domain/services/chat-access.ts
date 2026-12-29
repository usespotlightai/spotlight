import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import type { TeamStanding } from '@work/domain/value-objects/team-standing.vo';

export interface ChatOwnership {
  readonly startedBy: UserId | null;
  readonly scope: ChatScope;
}

export const ChatAccess = {
  opensTo(
    chat: ChatOwnership,
    viewer: UserId,
    standing: TeamStanding,
  ): boolean {
    return chat.scope.isShared
      ? standing.readsTeamChats
      : (chat.startedBy?.equals(viewer) ?? false) && standing.seesTasks;
  },
};
