import { useAgentsOfTeam } from '@/hooks/api/useAgents';
import { useMembers } from '@/hooks/api/useMembers';
import type { Mention } from '@/lib/mention';

type Audience = {
  readonly slug: string | undefined;
  readonly teamId: string | undefined;
  /** Whether the team reads the message too, as in a shared chat. */
  readonly withPeople?: boolean;
};

/** Who a message to the team’s agents can name with an @. */
export function useMentions({
  slug,
  teamId,
  withPeople = false,
}: Audience): readonly Mention[] {
  const agents = useAgentsOfTeam(slug, teamId);
  const { data: members = [] } = useMembers(withPeople ? teamId : undefined);

  return [
    ...agents.map(({ id, name, look }) => ({
      kind: 'agent' as const,
      id,
      name,
      look,
    })),
    ...members.map(({ id, name, image }) => ({
      kind: 'person' as const,
      id,
      name,
      image,
    })),
  ];
}
