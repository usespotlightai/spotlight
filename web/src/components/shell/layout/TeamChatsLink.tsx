import { TeamSectionLink } from '@/components/shell/layout/TeamSectionLink';
import { useHasChats } from '@/hooks/api/useHasChats';

type TeamChatsLinkProps = {
  slug: string;
  teamId: string;
  shown: boolean;
};

/** The viewer's chats on a team without an agent. Nothing where there are none. */
export function TeamChatsLink({ slug, teamId, shown }: TeamChatsLinkProps) {
  const { data: hasChats } = useHasChats(teamId, shown);

  return hasChats === true ? (
    <TeamSectionLink slug={slug} teamId={teamId} section="agent" />
  ) : null;
}
