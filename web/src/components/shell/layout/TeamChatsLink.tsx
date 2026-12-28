import { TeamSectionLink } from '@/components/shell/layout/TeamSectionLink';
import { useHasChats } from '@/hooks/api/useHasChats';
import { failed } from '@/lib/query';

type TeamChatsLinkProps = {
  slug: string;
  teamId: string;
  shown: boolean;
};

/** The viewer's chats on a team without an agent. Stays when it is unknown whether there are any. */
export function TeamChatsLink({ slug, teamId, shown }: TeamChatsLinkProps) {
  const hasChats = useHasChats(teamId, shown);

  return hasChats.data === true || failed(hasChats) ? (
    <TeamSectionLink slug={slug} teamId={teamId} section="agent" />
  ) : null;
}
