import { useMembers } from '@/hooks/api/useMembers';
import { useMe } from '@/hooks/useMe';

/** Whether the viewer is a member of the team. An admin can see a team without that. */
export function useOnTeam(teamId: string | undefined): boolean {
  const me = useMe();
  const { data: members = [] } = useMembers(teamId);

  return members.some((each) => each.id === me?.id);
}
