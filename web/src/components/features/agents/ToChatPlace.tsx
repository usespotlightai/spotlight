import { type Location, Navigate, useLocation } from 'react-router';

import type { Chat } from '@/lib/chat';
import { chatWithAgentPath, type TeamAgent } from '@/lib/team-agent';

type ToChatPlaceProps = {
  slug: string;
  teamId: string;
  agent: TeamAgent;
  chat: Chat;
};

/** Leads to where a chat is, from an address that takes it for another kind of chat. */
export function ToChatPlace({ slug, teamId, agent, chat }: ToChatPlaceProps) {
  const location: Location<unknown> = useLocation();
  const place = chatWithAgentPath(slug, chat, teamId, agent.id);

  return (
    place !== null && <Navigate replace to={place} state={location.state} />
  );
}
