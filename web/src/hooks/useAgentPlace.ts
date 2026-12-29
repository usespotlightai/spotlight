import { useMatch } from 'react-router';

import { useAgents } from '@/hooks/api/useAgents';
import type { Chat } from '@/lib/chat';
import { chatWithAgentPath } from '@/lib/team-agent';

/** Where a chat opened by its old address lives now. Null where that is still its place. */
export function useAgentPlace(
  slug: string | undefined,
  teamId: string | undefined,
  chat: Chat | undefined,
): string | null {
  const inTeam = useMatch('/w/:slug/team/:teamId/agent/:chatId') !== null;
  const { data: agents } = useAgents(inTeam ? slug : undefined);

  if (!inTeam || !chat || slug === undefined || teamId === undefined) {
    return null;
  }

  const first = agents?.find((each) => each.teamId === teamId);

  return chatWithAgentPath(slug, chat, teamId, first?.id);
}
